import CoreLocation
import Foundation

enum LocationTriggerPhase: String, Sendable {
    case enter
    case exit

    var title: String {
        switch self {
        case .enter: return "Arrive here"
        case .exit: return "Leave here"
        }
    }

    var detailTitle: String {
        switch self {
        case .enter: return "Arrive near here"
        case .exit: return "Leave here"
        }
    }
}

struct LocationTriggerEvent: Sendable, Hashable {
    static let defaultRadius: CLLocationDistance = 200
    private static let prefix = "Location:"
    private static let locale = Locale(identifier: "en_US_POSIX")

    let event: String
    let phase: LocationTriggerPhase
    let latitude: Double
    let longitude: Double
    let radius: CLLocationDistance

    var identifier: String { "wotann.location.\(Self.stableHash(event))" }
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: latitude, longitude: longitude) }

    var compactTitle: String { phase.title }
    var detailTitle: String { "\(phase.detailTitle) · \(Int(radius.rounded()))m" }

    static func make(
        phase: LocationTriggerPhase,
        coordinate: CLLocationCoordinate2D,
        radius: CLLocationDistance = defaultRadius
    ) -> LocationTriggerEvent {
        let event = String(
            format: "Location: %@ %.5f,%.5f radius %.0fm",
            locale: locale,
            phase.rawValue,
            coordinate.latitude,
            coordinate.longitude,
            radius
        )
        return LocationTriggerEvent(
            event: event,
            phase: phase,
            latitude: coordinate.latitude,
            longitude: coordinate.longitude,
            radius: radius
        )
    }

    static func parse(_ raw: String) -> LocationTriggerEvent? {
        let clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.hasPrefix(prefix) else { return nil }
        let parts = clean.dropFirst(prefix.count).trimmingCharacters(in: .whitespaces).split(separator: " ")
        guard parts.count >= 4,
              let phase = LocationTriggerPhase(rawValue: String(parts[0])),
              parts[2] == "radius"
        else { return nil }
        let coords = parts[1].split(separator: ",")
        guard coords.count == 2,
              let latitude = Double(coords[0]),
              let longitude = Double(coords[1])
        else { return nil }
        let radiusText = parts[3].trimmingCharacters(in: CharacterSet(charactersIn: "m"))
        guard let radius = Double(radiusText), radius > 0 else { return nil }
        return LocationTriggerEvent(event: clean, phase: phase, latitude: latitude, longitude: longitude, radius: radius)
    }

    static func compactTitle(for event: String) -> String? { parse(event)?.compactTitle }
    static func detailTitle(for event: String) -> String? { parse(event)?.detailTitle }

    private static func stableHash(_ value: String) -> String {
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in value.utf8 {
            hash ^= UInt64(byte)
            hash &*= 0x100000001b3
        }
        return String(hash, radix: 16)
    }
}

@MainActor
final class LocationTriggerCoordinator: NSObject, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let regionMapKey = "wotann.locationTriggerRegionMap"
    private var wantsAlwaysAuthorization = false
    private var authorizationContinuation: CheckedContinuation<CLAuthorizationStatus, Never>?
    private var locationContinuation: CheckedContinuation<CLLocationCoordinate2D?, Never>?
    private var locationRequestID: UUID?
    var onEvent: ((String) -> Void)?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    var authorizationStatus: CLAuthorizationStatus { manager.authorizationStatus }
    var locationReady: Bool { authorizationStatus == .authorizedAlways }
    var canUseCurrentLocation: Bool {
        authorizationStatus == .authorizedAlways || authorizationStatus == .authorizedWhenInUse
    }

    func requestOnboardingAuthorization() {
        guard CLLocationManager.locationServicesEnabled() else { return }
        wantsAlwaysAuthorization = true
        switch manager.authorizationStatus {
        case .notDetermined:
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse:
            manager.requestAlwaysAuthorization()
        default:
            break
        }
    }

    func currentLocationEvent(phase: LocationTriggerPhase) async -> String? {
        guard CLLocationManager.locationServicesEnabled() else { return nil }
        let status = await requestUsableLocationAuthorization()
        guard status == .authorizedAlways || status == .authorizedWhenInUse else { return nil }
        guard let coordinate = await requestCurrentCoordinate() else { return nil }
        return LocationTriggerEvent.make(phase: phase, coordinate: coordinate).event
    }

    func sync(goals: [AutonomyGoal]) {
        guard CLLocationManager.isMonitoringAvailable(for: CLCircularRegion.self) else { return }
        let locationEvents = Array(Set(goals.compactMap { goal -> LocationTriggerEvent? in
            guard goal.isActive, goal.isAppEventTrigger, let raw = goal.triggerPath else { return nil }
            return LocationTriggerEvent.parse(raw)
        })).prefix(20)

        let desired = Dictionary(uniqueKeysWithValues: locationEvents.map { ($0.identifier, $0) })
        for region in manager.monitoredRegions where region.identifier.hasPrefix("wotann.location.") {
            if desired[region.identifier] == nil { manager.stopMonitoring(for: region) }
        }
        saveRegionMap(desired.mapValues(\.event))
        guard canUseCurrentLocation else { return }
        for event in desired.values {
            if manager.monitoredRegions.contains(where: { $0.identifier == event.identifier }) { continue }
            let maximumRadius = manager.maximumRegionMonitoringDistance
            let radius = maximumRadius > 0 ? min(event.radius, maximumRadius) : event.radius
            let region = CLCircularRegion(
                center: event.coordinate,
                radius: radius,
                identifier: event.identifier
            )
            region.notifyOnEntry = event.phase == .enter
            region.notifyOnExit = event.phase == .exit
            manager.startMonitoring(for: region)
        }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        authorizationContinuation?.resume(returning: status)
        authorizationContinuation = nil
        if wantsAlwaysAuthorization, manager.authorizationStatus == .authorizedWhenInUse {
            wantsAlwaysAuthorization = false
            manager.requestAlwaysAuthorization()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let coordinate = locations.last?.coordinate
        locationContinuation?.resume(returning: coordinate)
        locationContinuation = nil
        locationRequestID = nil
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        locationContinuation?.resume(returning: nil)
        locationContinuation = nil
        locationRequestID = nil
    }

    func locationManager(_ manager: CLLocationManager, didEnterRegion region: CLRegion) {
        handle(region: region, phase: .enter)
    }

    func locationManager(_ manager: CLLocationManager, didExitRegion region: CLRegion) {
        handle(region: region, phase: .exit)
    }

    private func requestCurrentCoordinate() async -> CLLocationCoordinate2D? {
        if locationContinuation != nil { return nil }
        return await withCheckedContinuation { continuation in
            let requestID = UUID()
            locationRequestID = requestID
            locationContinuation = continuation
            manager.requestLocation()
            Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(8))
                guard let self, self.locationRequestID == requestID else { return }
                self.locationContinuation?.resume(returning: nil)
                self.locationContinuation = nil
                self.locationRequestID = nil
            }
        }
    }

    private func requestUsableLocationAuthorization() async -> CLAuthorizationStatus {
        let status = manager.authorizationStatus
        guard status == .notDetermined else { return status }
        if authorizationContinuation != nil { return status }
        return await withCheckedContinuation { continuation in
            authorizationContinuation = continuation
            manager.requestWhenInUseAuthorization()
        }
    }

    private func handle(region: CLRegion, phase: LocationTriggerPhase) {
        guard let raw = loadRegionMap()[region.identifier],
              let event = LocationTriggerEvent.parse(raw),
              event.phase == phase
        else { return }
        onEvent?(event.event)
    }

    private func loadRegionMap() -> [String: String] {
        guard let data = UserDefaults.standard.data(forKey: regionMapKey),
              let map = try? JSONDecoder().decode([String: String].self, from: data)
        else { return [:] }
        return map
    }

    private func saveRegionMap(_ map: [String: String]) {
        guard let data = try? JSONEncoder().encode(map) else { return }
        UserDefaults.standard.set(data, forKey: regionMapKey)
    }
}
