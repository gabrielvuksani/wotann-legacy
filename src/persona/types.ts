/** Who the agent is. `name` may be empty — the brand is an open product decision. */
export interface Identity {
  readonly name: string;
  readonly role: string;
}

/** What the agent values — the principles that shape every reply. */
export interface Soul {
  readonly values: readonly string[];
}

/** How the agent speaks, and to whom. */
export interface Voice {
  readonly tone: string;
  readonly audience: string;
}

/**
 * The personality triad. An immutable value type rendered to a system-prompt
 * fragment by `renderPersona`. Loaded from disk (with defaults) by `loadPersona`.
 */
export interface Persona {
  readonly identity: Identity;
  readonly soul: Soul;
  readonly voice: Voice;
}
