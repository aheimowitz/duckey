/**
 * Picture-tile controls shared by the settings page and the getting started
 * guide, so both show the same choices with the same names.
 */
import React from "react";
import type { ThemeMode, VaultTimeout } from "@shared/types";

/* ── Mode ─────────────────────────────────────────────────────────── */

export const MODE_LABELS: Record<ThemeMode, string> = {
    system: "Match system",
    light: "Light",
    dark: "Dark",
};

export const ModeTiles: React.FC<{ value: ThemeMode; onChange: (mode: ThemeMode) => void }> = ({ value, onChange }) => (
    <div className="mode-tiles" role="radiogroup" aria-label="Mode">
        {(["system", "light", "dark"] as ThemeMode[]).map((mode) => (
            <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={value === mode}
                className={`mode-tile${value === mode ? " selected" : ""}`}
                onClick={() => value !== mode && onChange(mode)}
            >
                <span className={`mode-preview ${mode}`} aria-hidden="true">
                    <span className="mode-preview-half light">
                        <span className="mode-preview-bar" />
                        <span className="mode-preview-line" />
                        <span className="mode-preview-line short" />
                    </span>
                    <span className="mode-preview-half dark">
                        <span className="mode-preview-bar" />
                        <span className="mode-preview-line" />
                        <span className="mode-preview-line short" />
                    </span>
                </span>
                <span className="mode-tile-label">{MODE_LABELS[mode]}</span>
            </button>
        ))}
    </div>
);

/* ── Autofill: when one code matches ──────────────────────────────── */

export const AUTOFILL_QUESTION = "When one code matches the site";
export const FILL_FOR_ME = "Fill it for me";
export const LET_ME_PICK = "Let me pick";

/**
 * The autoFillSingleMatch choice. `fillForMe` is the setting's value.
 */
export const AutofillTiles: React.FC<{ fillForMe: boolean; onChange: (fillForMe: boolean) => void }> = ({
    fillForMe,
    onChange,
}) => (
    <div className="choice-tiles" role="radiogroup" aria-label={AUTOFILL_QUESTION}>
        <ChoiceTile
            selected={fillForMe}
            title={FILL_FOR_ME}
            description="Duckey fills the code as soon as the field appears."
            onSelect={() => !fillForMe && onChange(true)}
            preview={
                <span className="fill-preview">
                    <span className="fill-preview-field filled">
                        <span className="fill-preview-code">482 913</span>
                        <DuckeyDot />
                    </span>
                </span>
            }
        />
        <ChoiceTile
            selected={!fillForMe}
            title={LET_ME_PICK}
            description="The code list opens so you choose. You can search all your codes if none match."
            onSelect={() => fillForMe && onChange(false)}
            preview={
                <span className="fill-preview">
                    <span className="fill-preview-field">
                        <span className="fill-preview-placeholder" />
                        <DuckeyDot />
                    </span>
                    <span className="fill-preview-list">
                        <span className="fill-preview-item active" />
                        <span className="fill-preview-item" />
                    </span>
                </span>
            }
        />
    </div>
);

/* ── Lock automatically ───────────────────────────────────────────── */

export const IDLE_TIMEOUTS: { value: VaultTimeout; label: string }[] = [
    { value: "5", label: "5 min" },
    { value: "15", label: "15 min" },
    { value: "60", label: "1 hour" },
    { value: "240", label: "4 hours" },
];

const isIdleTimeout = (value: VaultTimeout) => IDLE_TIMEOUTS.some((t) => t.value === value);

/** Short description of a lock setting, for summaries. */
export const describeLock = (value: VaultTimeout): string => {
    if (value === "onRestart") return "When the browser restarts";
    if (value === "onSystemLock") return "When your computer locks";
    if (value === "never") return "Never";
    const idle = IDLE_TIMEOUTS.find((t) => t.value === value);
    return `After ${idle?.label ?? `${value} min`} idle`;
};

export const LockTiles: React.FC<{ value: VaultTimeout; onChange: (value: VaultTimeout) => void }> = ({
    value,
    onChange,
}) => (
    <div className="lock-tiles" role="radiogroup" aria-label="Lock automatically">
        <LockTile
            selected={value === "onRestart"}
            title="When the browser restarts"
            description="Stays unlocked until you close the browser."
            icon={<path d="M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4M4 13a8 8 0 0 0 14.9 3.5M20 20v-4h-4" />}
            onSelect={() => onChange("onRestart")}
        />
        <LockTile
            selected={value === "onSystemLock"}
            title="When your computer locks"
            description="When you lock your screen, and when the browser restarts."
            icon={<path d="M3 4h18v12H3zM8 20h8M12 16v4M10 10h4v3h-4zM10.5 10V8.5a1.5 1.5 0 0 1 3 0V10" />}
            onSelect={() => onChange("onSystemLock")}
        />
        <LockTile
            selected={isIdleTimeout(value)}
            title="When your computer is idle"
            description="After no activity for a while, and when the browser restarts."
            icon={<path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z" />}
            onSelect={() => !isIdleTimeout(value) && onChange("15")}
        >
            <div className="lock-chips" role="group" aria-label="Idle time">
                {IDLE_TIMEOUTS.map((t) => (
                    <button
                        key={t.value}
                        type="button"
                        className={`lock-chip${value === t.value ? " selected" : ""}`}
                        aria-pressed={value === t.value}
                        onClick={() => onChange(t.value)}
                    >
                        {t.label}
                    </button>
                ))}
            </div>
        </LockTile>
        <LockTile
            selected={value === "never"}
            title="Never"
            description="Only when you lock it yourself from the popup."
            icon={<path d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 7.5-2" />}
            onSelect={() => onChange("never")}
        />
    </div>
);

/* ── Building blocks ──────────────────────────────────────────────── */

/**
 * A large selectable tile with a small picture above its title, used for
 * choices that are easier to grasp visually.
 */
export const ChoiceTile: React.FC<{
    selected: boolean;
    title: string;
    description: string;
    preview: React.ReactNode;
    onSelect: () => void;
}> = ({ selected, title, description, preview, onSelect }) => (
    <button
        type="button"
        role="radio"
        aria-checked={selected}
        className={`choice-tile${selected ? " selected" : ""}`}
        onClick={onSelect}
    >
        <span className="choice-tile-preview" aria-hidden="true">{preview}</span>
        <span className="choice-tile-title">{title}</span>
        <span className="choice-tile-description">{description}</span>
    </button>
);

/**
 * One "Lock automatically" choice. Extra controls (the idle-time chips) sit
 * under the tile's main button rather than inside it.
 */
const LockTile: React.FC<{
    selected: boolean;
    title: string;
    description: string;
    icon: React.ReactNode;
    onSelect: () => void;
    children?: React.ReactNode;
}> = ({ selected, title, description, icon, onSelect, children }) => (
    <div className={`lock-tile${selected ? " selected" : ""}`}>
        <button type="button" role="radio" aria-checked={selected} className="lock-tile-main" onClick={onSelect}>
            <span className="lock-tile-icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    {icon}
                </svg>
            </span>
            <span className="lock-tile-text">
                <span className="lock-tile-title">{title}</span>
                <span className="lock-tile-description">{description}</span>
            </span>
        </button>
        {children}
    </div>
);

/** Small Duckey mark as it appears inside a code field */
const DuckeyDot: React.FC = () => <span className="fill-preview-dot" />;
