import EventKit
import Foundation

enum AwayPhoneActionError: LocalizedError {
    case calendarAccess
    case remindersAccess
    case missingCalendar
    case missingReminderList
    case missingDate
    case badDate(String)
    case unknownAction

    var errorDescription: String? {
        switch self {
        case .calendarAccess:
            return "Calendar access is not available on this iPhone. Open Settings to allow Wotann to add events."
        case .remindersAccess:
            return "Reminders access is not available on this iPhone. Open Settings to allow Wotann to add reminders."
        case .missingCalendar:
            return "No writable calendar is available on this iPhone."
        case .missingReminderList:
            return "No writable reminders list is available on this iPhone."
        case .missingDate:
            return "That needs a specific date or time before Wotann can add it."
        case .badDate(let value):
            return "Wotann could not understand the date \"\(value)\"."
        case .unknownAction:
            return "That iPhone action is not supported yet."
        }
    }
}

struct AwayPhoneAction: Codable, Equatable, Sendable {
    enum Kind: String, Codable, Sendable {
        case reminder
        case calendarEvent = "calendar_event"
    }

    let kind: Kind
    let title: String
    let notes: String?
    let dueAt: String?
    let startAt: String?
    let endAt: String?

    private static let startMarker = "<wotann_phone_action>"
    private static let endMarker = "</wotann_phone_action>"

    struct Extraction: Equatable {
        let visibleText: String
        let action: AwayPhoneAction?
    }

    static func visibleText(from raw: String) -> String {
        extract(from: raw).visibleText
    }

    static func extract(from raw: String) -> Extraction {
        guard let start = raw.range(of: startMarker) else {
            return Extraction(visibleText: raw.trimmingCharacters(in: .whitespacesAndNewlines), action: nil)
        }
        var visible = raw
        var action: AwayPhoneAction?
        if let end = raw.range(of: endMarker, range: start.upperBound..<raw.endIndex) {
            let payload = String(raw[start.upperBound..<end.lowerBound])
            if let data = payload.data(using: .utf8) {
                action = try? JSONDecoder().decode(AwayPhoneAction.self, from: data)
            }
            visible.removeSubrange(start.lowerBound..<end.upperBound)
        } else {
            visible.removeSubrange(start.lowerBound..<visible.endIndex)
        }
        return Extraction(visibleText: visible.trimmingCharacters(in: .whitespacesAndNewlines), action: action)
    }
}

actor AwayReplyBuffer {
    private var raw = ""

    func append(_ delta: String) -> String {
        raw += delta
        return AwayPhoneAction.visibleText(from: raw)
    }

    func final() -> AwayPhoneAction.Extraction {
        AwayPhoneAction.extract(from: raw)
    }
}

@MainActor
final class AwayEventKitHands {
    static let shared = AwayEventKitHands()

    private let store = EKEventStore()

    private init() {}

    nonisolated static var calendarStatus: EKAuthorizationStatus {
        EKEventStore.authorizationStatus(for: .event)
    }

    nonisolated static var remindersStatus: EKAuthorizationStatus {
        EKEventStore.authorizationStatus(for: .reminder)
    }

    nonisolated static func calendarReady(_ status: EKAuthorizationStatus = calendarStatus) -> Bool {
        status == .fullAccess || status == .writeOnly
    }

    nonisolated static func remindersReady(_ status: EKAuthorizationStatus = remindersStatus) -> Bool {
        status == .fullAccess
    }

    nonisolated static func needsCalendarPrompt(_ status: EKAuthorizationStatus = calendarStatus) -> Bool {
        status == .notDetermined
    }

    nonisolated static func needsRemindersPrompt(_ status: EKAuthorizationStatus = remindersStatus) -> Bool {
        status == .notDetermined
    }

    func requestCalendarAccess() async {
        guard Self.needsCalendarPrompt() else { return }
        _ = await withCheckedContinuation { continuation in
            store.requestWriteOnlyAccessToEvents { granted, _ in
                continuation.resume(returning: granted)
            }
        }
    }

    func requestRemindersAccess() async {
        guard Self.needsRemindersPrompt() else { return }
        _ = await withCheckedContinuation { continuation in
            store.requestFullAccessToReminders { granted, _ in
                continuation.resume(returning: granted)
            }
        }
    }

    func perform(_ action: AwayPhoneAction) async throws -> String {
        switch action.kind {
        case .reminder:
            return try await addReminder(action)
        case .calendarEvent:
            return try await addCalendarEvent(action)
        }
    }

    private func addReminder(_ action: AwayPhoneAction) async throws -> String {
        try await ensureRemindersAccess()
        guard let list = store.defaultCalendarForNewReminders() else { throw AwayPhoneActionError.missingReminderList }
        let title = action.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw AwayPhoneActionError.unknownAction }

        let reminder = EKReminder(eventStore: store)
        reminder.title = title
        reminder.notes = action.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        if let dueAt = action.dueAt?.trimmingCharacters(in: .whitespacesAndNewlines), !dueAt.isEmpty {
            let due = try parseDate(dueAt)
            reminder.dueDateComponents = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: due)
        }
        reminder.calendar = list
        try store.save(reminder, commit: true)
        return "Added to Reminders on this iPhone: \(title)"
    }

    private func addCalendarEvent(_ action: AwayPhoneAction) async throws -> String {
        try await ensureCalendarAccess()
        guard let calendar = store.defaultCalendarForNewEvents else { throw AwayPhoneActionError.missingCalendar }
        let title = action.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw AwayPhoneActionError.unknownAction }
        guard let startAt = action.startAt?.trimmingCharacters(in: .whitespacesAndNewlines), !startAt.isEmpty else {
            throw AwayPhoneActionError.missingDate
        }
        let start = try parseDate(startAt)
        let end: Date
        if let endAt = action.endAt?.trimmingCharacters(in: .whitespacesAndNewlines), !endAt.isEmpty {
            let parsed = try parseDate(endAt)
            end = parsed > start ? parsed : start.addingTimeInterval(3600)
        } else {
            end = start.addingTimeInterval(3600)
        }

        let event = EKEvent(eventStore: store)
        event.calendar = calendar
        event.title = title
        event.notes = action.notes?.trimmingCharacters(in: .whitespacesAndNewlines)
        event.startDate = start
        event.endDate = end
        try store.save(event, span: .thisEvent, commit: true)
        return "Added to Calendar on this iPhone: \(title)"
    }

    private func ensureCalendarAccess() async throws {
        if Self.calendarReady() { return }
        if Self.needsCalendarPrompt() { await requestCalendarAccess() }
        guard Self.calendarReady() else { throw AwayPhoneActionError.calendarAccess }
    }

    private func ensureRemindersAccess() async throws {
        if Self.remindersReady() { return }
        if Self.needsRemindersPrompt() { await requestRemindersAccess() }
        guard Self.remindersReady() else { throw AwayPhoneActionError.remindersAccess }
    }

    private func parseDate(_ value: String) throws -> Date {
        let withFractional = ISO8601DateFormatter()
        withFractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = withFractional.date(from: value) { return date }
        let standard = ISO8601DateFormatter()
        standard.formatOptions = [.withInternetDateTime]
        if let date = standard.date(from: value) { return date }
        throw AwayPhoneActionError.badDate(value)
    }
}
