/**
 * Getting started guide. Opens after the first login and is linked from the
 * settings page so it can be revisited. Walks the user through setting up
 * Starts by showing how Duckey fills codes, walks through appearance,
 * autofill behavior, locking and a PIN, and ends with where to get help.
 */
import React, { useEffect, useRef, useState } from "react";
import { browser, openOptionsPage, sendMessage } from "@shared/browser";
import { applyAccent, useTheme } from "@shared/useTheme";
import { NEW_ISSUE_URL, getReviewUrl } from "@shared/links";
import type { AccentTheme, AuthState, ExtensionSettings } from "@shared/types";
import { AccentChooser } from "../options/AccentPicker";
import { AUTOFILL_QUESTION, AutofillTiles, LET_ME_PICK, LockTiles, ModeTiles } from "../options/controls";

type SaveFn = (changes: Partial<ExtensionSettings>) => void;

interface StepDef {
    label: string;
    icon: React.ReactNode;
}

const STEPS: StepDef[] = [
    { label: "Welcome", icon: <KeyIcon /> },
    { label: "Appearance", icon: <PaletteIcon /> },
    { label: "Autofill", icon: <ShieldIcon /> },
    { label: "Lock & unlock", icon: <LockIcon /> },
    { label: "Done", icon: <CheckIcon /> },
];

export const App: React.FC = () => {

    const [step, setStep] = useState(0);
    const [settings, setSettings] = useState<ExtensionSettings | null>(null);
    useTheme(undefined, settings?.theme);
    const [authState, setAuthState] = useState<AuthState | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        sendMessage<{ success: boolean; data?: ExtensionSettings }>({ type: "GET_SETTINGS" })
            .then((res) => {
                if (res.success && res.data) setSettings(res.data);
            })
            .catch(console.error);
        sendMessage<{ success: boolean; data?: AuthState }>({ type: "GET_AUTH_STATE" })
            .then((res) => {
                if (res.success && res.data) setAuthState(res.data);
            })
            .catch(console.error);
    }, []);

    const save: SaveFn = async (changes) => {
        setError(null);
        const previous = settings;
        setSettings((prev) => (prev ? { ...prev, ...changes } : prev));
        try {
            const res = await sendMessage<{ success: boolean; error?: string }>({
                type: "SET_SETTINGS",
                settings: changes,
            });
            if (!res.success) throw new Error(res.error || "Failed to save");
        } catch (e) {
            setSettings(previous);
            setError(e instanceof Error ? e.message : "Failed to save");
        }
    };

    // On narrow windows the steps are a sideways-scrolling row; keep the
    // current one in view
    useEffect(() => {
        document.querySelector(".guide-step.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }, [step]);

    const goTo = (i: number) => {
        setStep(i);
        setError(null);
    };

    const isLast = step === STEPS.length - 1;
    const current = STEPS[step]!;

    return (
        <div className="options-layout welcome-page">
            <nav className="options-nav" aria-label="Setup steps">
                <div className="nav-brand">
                    <Logo />
                    <span>Duckey</span>
                </div>
                <p className="guide-progress-label">
                    Set up Duckey · Step {step + 1} of {STEPS.length}
                </p>
                <ol className="nav-items guide-steps">
                    {STEPS.map((s, i) => (
                        <li key={s.label}>
                            <button
                                className={`nav-item guide-step${i === step ? " active" : ""}${i < step ? " done" : ""}`}
                                aria-current={i === step ? "step" : undefined}
                                onClick={() => goTo(i)}
                            >
                                <span className="guide-step-marker" aria-hidden="true">
                                    {i < step ? (
                                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                            <path d="M5 12.5l4.5 4.5L19 7.5" />
                                        </svg>
                                    ) : (
                                        i + 1
                                    )}
                                </span>
                                {s.label}
                            </button>
                        </li>
                    ))}
                </ol>
                <div className="nav-bottom">
                    <div className="nav-links">
                        <button className="nav-link" onClick={() => openOptionsPage().catch(console.error)}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
                                <circle cx="16" cy="6" r="2" />
                                <circle cx="10" cy="12" r="2" />
                                <circle cx="18" cy="18" r="2" />
                            </svg>
                            All settings
                        </button>
                    </div>
                </div>
            </nav>

            <div className="options-body welcome-body">
            <main className={`welcome-card${isLast ? " is-done" : ""}`} key={step}>
                <div className={`welcome-step-icon${isLast ? " done" : ""}`} aria-hidden="true">
                    {isLast ? <DoneBurst /> : current.icon}
                </div>
                <p className="welcome-eyebrow">{current.label}</p>

                {step === 0 && <WelcomeStep />}
                {step === 1 &&
                    (settings ? (
                        <AppearanceStep
                            settings={settings}
                            save={save}
                            setLocal={(changes) => setSettings((prev) => (prev ? { ...prev, ...changes } : prev))}
                        />
                    ) : (
                        <Loading />
                    ))}
                {step === 2 && (settings ? <AutofillStep settings={settings} save={save} /> : <Loading />)}
                {step === 3 &&
                    (settings ? (
                        <SecurityStep
                            settings={settings}
                            save={save}
                            authState={authState}
                            onPinSet={() => setAuthState((prev) => (prev ? { ...prev, hasPIN: true } : prev))}
                        />
                    ) : (
                        <Loading />
                    ))}
                {step === 4 && <DoneStep />}

                {error && <p className="welcome-error">{error}</p>}

                <footer className="welcome-nav">
                    {step > 0 ? (
                        <button className="welcome-text-button" onClick={() => goTo(step - 1)}>
                            ← Back
                        </button>
                    ) : (
                        <span />
                    )}
                    {isLast ? (
                        <button className="welcome-button" onClick={closeTab}>
                            Finish
                        </button>
                    ) : (
                        <button className="welcome-button" onClick={() => goTo(step + 1)}>
                            {step === 0 ? "Let's set it up" : "Continue"}
                        </button>
                    )}
                </footer>
            </main>
            </div>
        </div>
    );
};

const Loading: React.FC = () => <p className="welcome-fine">Loading settings...</p>;

const WelcomeStep: React.FC = () => (
    <>
        <h1>Your Ente Auth codes, right in the browser</h1>
        <p className="welcome-lead">
            Duckey fills your 2FA codes wherever you log in. Here's how, then we'll set it up the way you like.
        </p>

        <h3 className="welcome-subheading">Three ways to fill a code</h3>
        <div className="welcome-tiles">
            <div className="welcome-tile">
                <OnPagePreview />
                <h3>On the page</h3>
                <p>Duckey adds its icon to 2FA code fields. Click it to pick a code.</p>
            </div>
            <div className="welcome-tile">
                <ToolbarPreview />
                <h3>From the toolbar</h3>
                <p>Search, copy, add and edit codes, or scan a QR code showing on the current page.</p>
            </div>
            <div className="welcome-tile">
                <RightClickPreview />
                <h3>Right-click</h3>
                <p>
                    Field not detected? Right-click it and choose <em>Fill code with Duckey</em>. Tick{" "}
                    <em>Always use this field</em> and Duckey will remember it.
                </p>
            </div>
        </div>

        <ul className="welcome-points">
            <li>
                <strong>End-to-end encrypted.</strong> Codes are decrypted only on this device, and your password
                never leaves it.
            </li>
            <li>
                <strong>Always in sync.</strong> Changes in the Ente Auth app show up here within 5 minutes, and
                codes you add here show up in the app.
            </li>
        </ul>
        <p className="welcome-fine">
            Everything here can be changed later in Settings. Duckey is an independent, open-source project.
        </p>
    </>
);

const AppearanceStep: React.FC<{
    settings: ExtensionSettings;
    save: SaveFn;
    setLocal: (changes: Partial<ExtensionSettings>) => void;
}> = ({ settings, save, setLocal }) => {
    const accentTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    const setAccent = (accentTheme: AccentTheme, accentCustomColor: string) => {
        // Apply live, save once the user pauses (the color picker fires
        // continuously while dragging)
        applyAccent(accentTheme, accentCustomColor);
        setLocal({ accentTheme, accentCustomColor });
        clearTimeout(accentTimer.current);
        accentTimer.current = setTimeout(() => save({ accentTheme, accentCustomColor }), 400);
    };

    return (
        <>
            <h1>Make it yours</h1>
            <p className="welcome-lead">Pick a mode and an accent color. You'll see them change right here.</p>
            <h3 className="welcome-subheading">Mode</h3>
            <ModeTiles value={settings.theme} onChange={(theme) => save({ theme })} />
            <h3 className="welcome-subheading">Accent color</h3>
            <AccentChooser accent={settings.accentTheme} customColor={settings.accentCustomColor} onChange={setAccent} />
        </>
    );
};

const AutofillStep: React.FC<{ settings: ExtensionSettings; save: SaveFn }> = ({ settings, save }) => (
    <>
        <h1>How hands-off should autofill be?</h1>
        <p className="welcome-lead">
            Duckey can fill and submit codes on its own, or let you check each one first.
        </p>

        <h3 className="welcome-subheading">{AUTOFILL_QUESTION}</h3>
        <AutofillTiles
            fillForMe={settings.autoFillSingleMatch}
            onChange={(fillForMe) => save({ autoFillSingleMatch: fillForMe })}
        />

        <div className="welcome-group">
            <ToggleRow
                label="Submit after filling"
                description="Signs you in without a final click, whether Duckey fills the code or you pick it. Turn off to check the site first."
                checked={settings.autoSubmit}
                onChange={() => save({ autoSubmit: !settings.autoSubmit })}
            />
            <ToggleRow
                label="Match codes by name"
                description="Also suggest a code in the toolbar popup when the site has the same name. Pick it with “Remember for this site” to use it in the page."
                checked={settings.matchByName}
                onChange={() => save({ matchByName: !settings.matchByName })}
            />
            <ToggleRow
                label="Show autofill icon in code fields"
                description="Click it to pick a code."
                checked={settings.showAutofillIcon}
                onChange={() => save({ showAutofillIcon: !settings.showAutofillIcon })}
            />
        </div>

        <div className="welcome-callout">
            Duckey fills on its own only on HTTPS pages, and only on built-in sites, sites you add and exact domain
            names. <strong>{LET_ME_PICK}</strong> with <strong>Submit after filling</strong> off gives you a
            chance to check the address first.
        </div>
    </>
);

const SecurityStep: React.FC<{
    settings: ExtensionSettings;
    save: SaveFn;
    authState: AuthState | null;
    onPinSet: () => void;
}> = ({ settings, save, authState, onPinSet }) => {
    const [pin, setPin] = useState("");
    const [confirm, setConfirm] = useState("");
    const [lockOnRestart, setLockOnRestart] = useState(true);
    const [pinError, setPinError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [editing, setEditing] = useState(false);

    const hasPIN = !!authState?.hasPIN;
    const canSetPin = !!authState?.isUnlocked;

    const submitPin = async () => {
        setPinError(null);
        if (pin.length < 4) {
            setPinError("PIN must be at least 4 digits");
            return;
        }
        if (pin !== confirm) {
            setPinError("PINs don't match");
            return;
        }
        setSaving(true);
        try {
            const res = await sendMessage<{ success: boolean; error?: string }>({
                type: "SET_PIN",
                pin,
                lockOnRestart,
            });
            if (!res.success) throw new Error(res.error || "Failed to set PIN");
            setPin("");
            setConfirm("");
            setEditing(false);
            onPinSet();
        } catch (e) {
            setPinError(e instanceof Error ? e.message : "Failed to set PIN");
        } finally {
            setSaving(false);
        }
    };

    const digitsOnly = (v: string) => v.replace(/\D/g, "").slice(0, 8);

    return (
        <>
            <h1>Lock it down</h1>
            <p className="welcome-lead">
                While Duckey is locked it can't show or fill codes. Choose when it locks, and set a PIN so unlocking
                is quick. Your Ente password always works.
            </p>

            <h3 className="welcome-subheading">Lock automatically</h3>

            <LockTiles value={settings.vaultTimeout} onChange={(vaultTimeout) => save({ vaultTimeout })} />

            <div className="welcome-pin">
                <div className="welcome-pin-header">
                    <div className="welcome-row-text">
                        <label>Unlock with a PIN</label>
                        <span>4–8 digits instead of your Ente password. Stored only on this device, never sent to Ente.</span>
                    </div>
                    {hasPIN && !editing && <span className="welcome-badge">PIN set</span>}
                </div>

                {!canSetPin ? (
                    <p className="welcome-fine">Unlock Duckey from the toolbar popup to set a PIN.</p>
                ) : hasPIN && !editing ? (
                    <button className="welcome-button secondary small" onClick={() => setEditing(true)}>
                        Change PIN
                    </button>
                ) : (
                    <>
                        <div className="welcome-pin-fields">
                            <input
                                type="password"
                                inputMode="numeric"
                                className="form-input"
                                placeholder="PIN (4–8 digits)"
                                aria-label="PIN"
                                value={pin}
                                onChange={(e) => setPin(digitsOnly(e.target.value))}
                                autoComplete="new-password"
                            />
                            <input
                                type="password"
                                inputMode="numeric"
                                className="form-input"
                                placeholder="Confirm PIN"
                                aria-label="Confirm PIN"
                                value={confirm}
                                onChange={(e) => setConfirm(digitsOnly(e.target.value))}
                                onKeyDown={(e) => e.key === "Enter" && submitPin()}
                                autoComplete="new-password"
                            />
                        </div>
                        <label className="welcome-check">
                            <input
                                type="checkbox"
                                checked={lockOnRestart}
                                onChange={(e) => setLockOnRestart(e.target.checked)}
                            />
                            <span>Ask for your Ente password after a browser restart (recommended)</span>
                        </label>
                        {pinError && <p className="welcome-error">{pinError}</p>}
                        <div className="welcome-pin-actions">
                            {editing && (
                                <button className="welcome-text-button" onClick={() => setEditing(false)}>
                                    Cancel
                                </button>
                            )}
                            <button
                                className="welcome-button small"
                                onClick={submitPin}
                                disabled={saving || pin.length < 4}
                            >
                                {saving ? "Saving..." : "Set PIN"}
                            </button>
                        </div>
                    </>
                )}
            </div>
        </>
    );
};

const DoneStep: React.FC = () => (
    <>
        <div className="done-header">
            <h1>You're all set!</h1>
            <p className="welcome-lead">
                Head to any site that asks for a 2FA code and Duckey will take it from there.
            </p>
            <p className="welcome-fine">
                Tip: pin Duckey from your browser's extensions menu (the puzzle piece) so it's one click away.
            </p>
        </div>

        <h3 className="welcome-subheading">If something's off</h3>
        <div className="welcome-tiles two">
            <div className="welcome-tile">
                <SiteMatchPreview />
                <h3>Wrong code, or none?</h3>
                <p>
                    Add the site in Settings → <strong>Site matching</strong> and pick the code it uses.
                </p>
            </div>
            <div className="welcome-tile">
                <RightClickPreview />
                <h3>Field not working?</h3>
                <p>
                    Right-click it, choose <em>Fill code with Duckey</em> and tick <em>Always use this field</em>. To
                    get it fixed for everyone, choose <em>Report a problem with this field</em> instead.
                </p>
            </div>
        </div>

        <p className="done-help">
            Anything else?{" "}
            <a href={NEW_ISSUE_URL} target="_blank" rel="noopener noreferrer">
                Open an issue on GitHub
            </a>
            .
        </p>
        <div className="done-review">
            <span className="done-stars" aria-hidden="true">
                {Array.from({ length: 5 }, (_, i) => (
                    <svg key={i} width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 2.8l2.83 5.73 6.32.92-4.57 4.46 1.08 6.3L12 17.24l-5.66 2.97 1.08-6.3L2.85 9.45l6.32-.92L12 2.8z" />
                    </svg>
                ))}
            </span>
            <p>
                If Duckey earns it, please{" "}
                <a href={getReviewUrl()} target="_blank" rel="noopener noreferrer">
                    leave a review
                </a>
                . It really helps us out.
            </p>
        </div>
    </>
);

/** Big check with a small burst of confetti, for the last step. */
const DoneBurst: React.FC = () => (
    <span className="done-burst">
        {Array.from({ length: 10 }, (_, i) => (
            <span key={i} className="done-confetti" style={{ "--i": i } as React.CSSProperties} />
        ))}
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
    </span>
);

/* Small drawn pictures for "Three ways to fill a code". Built from page
   styles so they follow light/dark mode and the accent color. */

const PointerIcon: React.FC = () => (
    <svg className="use-preview-pointer" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 3l14 7-6 2-2 6z" fill="var(--text-primary)" stroke="var(--background)" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
);

const OnPagePreview: React.FC = () => (
    <span className="fill-preview use-preview" aria-hidden="true">
        <span className="fill-preview-field">
            <span className="fill-preview-placeholder" />
            <span className="use-preview-dot-wrap">
                <span className="fill-preview-dot" />
                <PointerIcon />
            </span>
        </span>
        <span className="fill-preview-list">
            <span className="fill-preview-item active" />
            <span className="fill-preview-item" />
        </span>
    </span>
);

const ToolbarPreview: React.FC = () => (
    <span className="fill-preview use-preview toolbar" aria-hidden="true">
        <span className="use-preview-toolbar">
            <span className="use-preview-address" />
            <span className="use-preview-toolbar-icon" />
            <span className="use-preview-toolbar-icon duckey" />
        </span>
        <span className="use-preview-popup">
            {["482 913", "190 274", "735 016"].map((code, i) => (
                <span key={code} className={`use-preview-popup-row${i === 0 ? " active" : ""}`}>
                    <span className="use-preview-popup-name" />
                    <span className="use-preview-popup-code">{code}</span>
                </span>
            ))}
        </span>
    </span>
);

/** A Site matching row: a site pointed at the code it uses. */
const SiteMatchPreview: React.FC = () => (
    <span className="fill-preview use-preview sites" aria-hidden="true">
        <span className="use-preview-site-row">
            <span className="use-preview-site-name" />
            <span className="use-preview-site-arrow">→</span>
            <span className="use-preview-site-code" />
        </span>
        <span className="use-preview-site-row added">
            <span className="use-preview-site-domain">example.com</span>
            <span className="use-preview-site-arrow">→</span>
            <span className="use-preview-site-code">
                <span className="fill-preview-dot" />
                Example
            </span>
        </span>
        <span className="use-preview-site-row">
            <span className="use-preview-site-name short" />
            <span className="use-preview-site-arrow">→</span>
            <span className="use-preview-site-code" />
        </span>
    </span>
);

const RightClickPreview: React.FC = () => (
    <span className="fill-preview use-preview right-click" aria-hidden="true">
        <span className="fill-preview-field">
            <span className="fill-preview-placeholder" />
        </span>
        <span className="use-preview-menu">
            <span className="use-preview-menu-item" />
            <span className="use-preview-menu-item" />
            <span className="use-preview-menu-item active">
                <span className="fill-preview-dot" />
                Fill code with Duckey
            </span>
        </span>
    </span>
);

const ToggleRow: React.FC<{
    label: string;
    description: string;
    checked: boolean;
    onChange: () => void;
}> = ({ label, description, checked, onChange }) => (
    <div className="welcome-row">
        <div className="welcome-row-text">
            <label>{label}</label>
            <span>{description}</span>
        </div>
        <label className="toggle">
            <input type="checkbox" checked={checked} onChange={onChange} aria-label={label} />
            <span className="toggle-slider"></span>
        </label>
    </div>
);

// tabs.remove also works when the tab wasn't opened by script (e.g. a link
// from the settings page), where window.close() is refused
const closeTab = (): void => {
    browser.tabs
        .getCurrent()
        .then((tab) => (tab?.id !== undefined ? browser.tabs.remove(tab.id) : window.close()))
        .catch(() => window.close());
};

// Duckey duck-key mark (same as the settings page)
function Logo(): React.ReactElement {
    return (
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect width="24" height="24" rx="5.25" style={{ fill: "var(--accent)" }} />
            <path d="M6.75 10.5C4.13 9.94 1.69 10.5 1.69 12C1.69 13.5 4.13 14.06 6.75 13.5Z" fill="#F7A325" />
            <path d="M11.25 10.31H21A.75.75 0 0 1 21.75 11.06V12.56A.75.75 0 0 1 21 13.31H20.25V15.75A.56.56 0 0 1 19.69 16.31H18.56A.56.56 0 0 1 18 15.75V13.31H16.88V14.81A.56.56 0 0 1 16.31 15.38H15.19A.56.56 0 0 1 14.63 14.81V13.31H11.25Z" fill="#FFF6E0" />
            <circle cx="9" cy="11.81" r="5.06" fill="#FFF6E0" />
            <circle cx="9.38" cy="10.31" r="0.94" fill="#0A5048" />
        </svg>
    );
}

// Step icons (24px outline set)
function Icon({ children }: { children: React.ReactNode }): React.ReactElement {
    return (
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            {children}
        </svg>
    );
}

function KeyIcon(): React.ReactElement {
    return (
        <Icon>
            <circle cx="8" cy="15" r="4" />
            <path d="M10.85 12.15 19 4M17 6l2 2M14 9l2 2" />
        </Icon>
    );
}

function PaletteIcon(): React.ReactElement {
    return (
        <Icon>
            <path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.6-.9 1.2-1.8-.4-.9.1-2.2 1.3-2.2H17a4 4 0 0 0 4-4c0-5.5-4-10-9-10z" />
            <circle cx="7.5" cy="11" r="1" />
            <circle cx="10.5" cy="7" r="1" />
            <circle cx="15" cy="8" r="1" />
        </Icon>
    );
}

function CheckIcon(): React.ReactElement {
    return (
        <Icon>
            <circle cx="12" cy="12" r="9" />
            <path d="M8 12.5l2.5 2.5L16 9.5" />
        </Icon>
    );
}

function ShieldIcon(): React.ReactElement {
    return (
        <Icon>
            <path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z" />
            <path d="M9 12l2 2 4-4" />
        </Icon>
    );
}

function LockIcon(): React.ReactElement {
    return (
        <Icon>
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </Icon>
    );
}
