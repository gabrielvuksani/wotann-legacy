/** What `browse_read` returns: the page, perceived structurally + as text. */
export interface PageView {
  readonly url: string;
  readonly title: string;
  /** Stable token for the page state the model perceived before taking a mutating action. */
  readonly state: string;
  readonly snapshot: string;
  readonly text: string;
  readonly loadTimedOut?: boolean;
  readonly blockedRequests?: readonly BlockedRequest[];
}

/** An element to act on, by its accessibility role + name as seen in the snapshot. */
export interface ElementTarget {
  readonly role: string;
  readonly name: string;
}

/** A browser tab the agent can switch back to. Indexes are 1-based for user/model readability. */
export interface BrowserTab {
  readonly index: number;
  readonly url: string;
  readonly title: string;
  readonly active: boolean;
}

/** A host/url blocked by the default-deny egress guard. */
export interface BlockedRequest {
  readonly host: string;
  readonly url: string;
  readonly count: number;
  readonly scheme?: string;
  readonly reason?: "off_allowlist" | "internal_target" | "internal_dns" | "unsupported_scheme" | "invalid_url";
  readonly lastSeenAt?: string;
}

export interface BrowserScreenshot {
  readonly url: string;
  readonly title: string;
  readonly pageState: string;
  readonly imageUrl: string;
  readonly width: number;
  readonly height: number;
  readonly scale?: number;
  readonly cropped?: boolean;
  readonly previewImageUrl?: string;
  readonly previewWidth?: number;
  readonly previewHeight?: number;
  readonly previewBytes?: number;
}

export interface BrowserDownload {
  readonly url: string;
  readonly title: string;
  readonly pageState: string;
  readonly snapshot: string;
  readonly text: string;
  readonly fileName: string;
  readonly path: string;
  readonly bytes: number;
}

export interface BrowserTextMatch {
  readonly index: number;
  readonly excerpt: string;
  readonly target?: ElementTarget;
}

export interface BrowserWaitTarget {
  readonly text?: string;
  readonly urlIncludes?: string;
  readonly role?: string;
  readonly name?: string;
  readonly absent?: boolean;
  readonly timeoutMs?: number;
}

export interface BrowserReadOptions {
  readonly timeoutMs?: number;
}

export interface BrowserFindTextOptions {
  readonly limit?: number;
  readonly contextChars?: number;
  readonly scrollTo?: number;
}

export interface BrowserFindTextResult {
  readonly view: PageView;
  readonly matches: readonly BrowserTextMatch[];
  readonly scrolledTo?: number;
}

/** Which way `scroll` moves the page. */
export type ScrollDirection = "up" | "down";

/** The browser capability the shell hands to tools. Stateful I/O - lives outside core. */
export interface BrowserSession {
  /** Navigate to a URL (allowlist is enforced by the caller) and read the page. */
  read(url: string, options?: BrowserReadOptions): Promise<PageView>;
  /** Read the current page without navigating. */
  currentPage(): Promise<PageView>;
  /** Find visible text in the current page and optionally scroll/select a specific match. */
  findText(query: string, options?: BrowserFindTextOptions): Promise<BrowserFindTextResult>;
  /** Wait until text, URL state, or an accessible element appears or disappears on the current page. */
  waitFor(target: BrowserWaitTarget): Promise<PageView>;
  /** Extract structured, deterministic page data from the current DOM. */
  extract(kind: import("./extract").BrowserExtractKind, limit: number): Promise<import("./extract").BrowserExtract>;
  /** Capture the current browser viewport as an image for visual fallback. */
  screenshot(options?: import("./screenshot").BrowserScreenshotOptions): Promise<BrowserScreenshot>;
  /** List open browser tabs. */
  tabs(): Promise<readonly BrowserTab[]>;
  /** Switch the current working tab, by 1-based index from `tabs()`. */
  switchToTab(index: number): Promise<PageView>;
  /** Return the recent off-allowlist requests blocked by the browser egress guard. */
  blockedRequests(): readonly BlockedRequest[];
  click(target: ElementTarget): Promise<PageView>;
  hover(target: ElementTarget): Promise<PageView>;
  type(target: ElementTarget, text: string, options?: import("./typing").BrowserTypeOptions): Promise<PageView>;
  /** Select an option in a native dropdown/select control; returns the resulting page state. */
  select(target: ElementTarget, option: string): Promise<PageView>;
  /** Set one or more local files on a file input; returns the resulting page state. */
  upload(target: ElementTarget, files: readonly string[]): Promise<PageView>;
  /** Click a page control that starts a download and return the completed file. */
  download(target: ElementTarget): Promise<BrowserDownload>;
  /** Press a single key (e.g. Enter to submit a form, Tab to move fields); returns the resulting page. */
  press(key: string): Promise<PageView>;
  /** Scroll the current page (loads lazy/infinite content); returns the resulting page. */
  scroll(direction: ScrollDirection): Promise<PageView>;
  /** Go back to the previous page (undo a navigation); returns the resulting page. */
  back(): Promise<PageView>;
  /** Return to the page URL from before the last browser action; does not reverse server-side effects. */
  undo(): Promise<PageView>;
  /** Whether navigating to this URL is currently permitted (default-deny allowlist). */
  allows(url: string): boolean;
  /** Grant this host for the rest of the session, after the user has consented to it. */
  allow(host: string): void;
  /** Replace the session's allowed hosts after Settings/RPC changes. */
  setAllowlist(hosts: readonly string[]): void;
  /**
   * Set this conversation's egress mode. Free egress (full/autopilot) permits any PUBLIC host without
   * a per-site prompt; gated (ask/read, the default) keeps default-deny against the allowlist plus the
   * curated static-asset CDNs. The SSRF/internal-host floor holds in BOTH modes. Optional so lightweight
   * test doubles can omit it; the real session implements it and starts gated until the shell sets it.
   */
  setEgressMode?(free: boolean): void;
  /** Stop the browser (kills the Chrome subprocess). */
  close(): Promise<void>;
}

export interface BrowserOptions {
  /** Dedicated profile dir - its own logins, never the user's real Chrome profile. */
  readonly userDataDir: string;
  readonly chromePath?: string;
  /** Headless hides the window; default is headed (watchable). Tests use headless. */
  readonly headless?: boolean;
  /** Default-deny allowlist; navigations to off-allowlist hosts are blocked at the request layer. */
  readonly allowlist?: readonly string[];
  /** Where Chrome should place completed downloads before tools copy them into the workspace. */
  readonly downloadDir?: string;
}
