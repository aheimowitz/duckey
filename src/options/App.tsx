/**
 * Options page application component: a sidebar of sections, one shown at a
 * time. The shown section follows the URL hash (#autofill, #lock, ...) so a
 * theme-change reload or a link can land on a given section.
 */
import React, { useEffect, useRef, useState, useMemo } from "react";
import { browser, sendMessage } from "@shared/browser";
import { NEW_ISSUE_URL, REPO_URL, getReviewUrl } from "@shared/links";
import { applyAccent, useTheme } from "@shared/useTheme";
import { getBuiltInMappings } from "@shared/domain-matcher";
import { biometricLabel, createBiometricCredential, describeBiometricError, isBiometricAvailable } from "@shared/biometric";
import type { AccentTheme, AuthState, BiometricConfig, Code, CustomDomainMapping, ExtensionSettings, ThemeMode, VaultTimeout } from "@shared/types";
import { SearchableSelect } from "./SearchableSelect";
import { AccentPicker } from "./AccentPicker";

/**
 * Get the extension version from the manifest.
 */
const getExtensionVersion = (): string => {
    try {
        return browser.runtime.getManifest().version;
    } catch {
        return "1.0.0";
    }
};

const WELCOME_URL = browser.runtime.getURL("welcome/index.html");

type SectionId = "account" | "autofill" | "lock" | "sites" | "appearance" | "advanced" | "about";

const SECTIONS: { id: SectionId; label: string; group: "main" | "more" }[] = [
    { id: "account", label: "Account", group: "main" },
    { id: "autofill", label: "Autofill", group: "main" },
    { id: "lock", label: "Lock & unlock", group: "main" },
    { id: "sites", label: "Site matching", group: "main" },
    { id: "appearance", label: "Appearance", group: "main" },
    { id: "advanced", label: "Advanced", group: "more" },
    { id: "about", label: "About", group: "more" },
];

const readHash = (): SectionId | null => {
    const id = window.location.hash.slice(1);
    return SECTIONS.some((s) => s.id === id) ? (id as SectionId) : null;
};

/**
 * "just now", "5 min ago", "3 h ago", "2 days ago".
 */
const formatAgo = (timestamp: number, now: number): string => {
    const minutes = Math.floor((now - timestamp) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    return `${days} ${days === 1 ? "day" : "days"} ago`;
};

export const App: React.FC = () => {
    // Initialize theme
    useTheme();

    const [settings, setSettings] = useState<ExtensionSettings | null>(null);
    const [authState, setAuthState] = useState<AuthState | null>(null);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loggingOut, setLoggingOut] = useState(false);
    const [syncing, setSyncing] = useState(false);
    const [syncError, setSyncError] = useState<string | null>(null);
    const [lastSync, setLastSync] = useState<number | undefined>(undefined);
    const [now, setNow] = useState(Date.now());

    const [hashSection, setHashSection] = useState<SectionId | null>(readHash);
    useEffect(() => {
        const onHash = () => setHashSection(readHash());
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);

    // Keep "synced 2 min ago" current
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(timer);
    }, []);

    // PIN management state
    const [hasPIN, setHasPIN] = useState(false);
    const [showPinSetup, setShowPinSetup] = useState(false);
    const [pinValue, setPinValue] = useState("");
    const [pinConfirm, setPinConfirm] = useState("");
    const [pinLockOnRestart, setPinLockOnRestart] = useState(true);
    const [pinError, setPinError] = useState<string | null>(null);
    const [pinSaving, setPinSaving] = useState(false);

    // Biometric unlock state
    const [biometric, setBiometric] = useState<BiometricConfig | undefined>(undefined);
    const [biometricAvailable, setBiometricAvailable] = useState(false);
    const [biometricBusy, setBiometricBusy] = useState(false);
    const [biometricError, setBiometricError] = useState<string | null>(null);

    // Domain mappings state
    const [customMappings, setCustomMappings] = useState<CustomDomainMapping[]>([]);
    const [codes, setCodes] = useState<Code[]>([]);
    const [showAddForm, setShowAddForm] = useState(false);
    const [newMappingDomain, setNewMappingDomain] = useState("");
    const [newMappingIssuer, setNewMappingIssuer] = useState("");
    const [addingMapping, setAddingMapping] = useState(false);
    const [showBuiltIn, setShowBuiltIn] = useState(false);
    const [builtInSearch, setBuiltInSearch] = useState("");
    const [expandedBuiltIn, setExpandedBuiltIn] = useState<string | null>(null);

    // Sites where "Offer to report missed fields" won't ask again
    const [mutedReportSites, setMutedReportSites] = useState(0);
    const [showReportDetails, setShowReportDetails] = useState(false);
    useEffect(() => {
        sendMessage<{ success: boolean; data?: { mutedSites: number } }>({ type: "GET_REPORT_SUGGESTION_STATS" })
            .then((res) => setMutedReportSites(res?.data?.mutedSites ?? 0))
            .catch(() => {});
    }, []);
    const resetReportSuggestions = () => {
        sendMessage({ type: "RESET_REPORT_SUGGESTIONS" })
            .then(() => setMutedReportSites(0))
            .catch(() => {});
    };

    // Load settings, auth state, and mappings on mount
    useEffect(() => {
        const loadData = async () => {
            try {
                const [settingsResponse, authResponse, mappingsResponse, codesResponse] = await Promise.all([
                    sendMessage<{ success: boolean; data?: ExtensionSettings }>({
                        type: "GET_SETTINGS",
                    }),
                    sendMessage<{ success: boolean; data?: AuthState }>({
                        type: "GET_AUTH_STATE",
                    }),
                    sendMessage<{ success: boolean; data?: CustomDomainMapping[] }>({
                        type: "GET_CUSTOM_MAPPINGS",
                    }),
                    sendMessage<{ success: boolean; data?: { codes: Code[]; lastSync?: number } }>({
                        type: "GET_CODES",
                    }),
                ]);

                if (settingsResponse.success && settingsResponse.data) {
                    setSettings(settingsResponse.data);
                }
                if (authResponse.success && authResponse.data) {
                    setAuthState(authResponse.data);
                    setHasPIN(!!authResponse.data.hasPIN);
                    setBiometric(authResponse.data.biometric);
                    if (authResponse.data.pinLockOnRestart !== undefined) {
                        setPinLockOnRestart(authResponse.data.pinLockOnRestart);
                    }
                }
                if (mappingsResponse.success && mappingsResponse.data) {
                    setCustomMappings(mappingsResponse.data);
                }
                if (codesResponse.success && codesResponse.data?.codes) {
                    setCodes(codesResponse.data.codes);
                    setLastSync(codesResponse.data.lastSync);
                }
            } catch (e) {
                console.error("Failed to load data:", e);
            }
        };

        loadData();
        isBiometricAvailable().then(setBiometricAvailable).catch(() => setBiometricAvailable(false));
    }, []);

    // Turn on biometric unlock: create a platform credential and wrap the master key with its PRF output
    const handleEnableBiometric = async () => {
        setBiometricError(null);
        setBiometricBusy(true);
        try {
            const { credentialId, prfSalt, prfOutput } = await createBiometricCredential(authState?.email ?? "");
            const res = await sendMessage<{ success: boolean; error?: string }>({
                type: "ENABLE_BIOMETRIC",
                credentialId,
                prfSalt,
                prfOutput,
            });
            if (res.success) {
                setBiometric({ credentialId, prfSalt });
            } else {
                setBiometricError(res.error || `Couldn't turn on ${biometricLabel()}`);
            }
        } catch (e) {
            setBiometricError(describeBiometricError(e));
        } finally {
            setBiometricBusy(false);
        }
    };

    const handleDisableBiometric = async () => {
        setBiometricError(null);
        const res = await sendMessage<{ success: boolean; error?: string }>({ type: "DISABLE_BIOMETRIC" });
        if (res.success) {
            setBiometric(undefined);
        } else {
            setBiometricError(res.error || `Couldn't turn off ${biometricLabel()}`);
        }
    };

    // Handle logout
    const handleLogout = async () => {
        setLoggingOut(true);
        try {
            await sendMessage({ type: "LOGOUT" });
            // Nothing on this page is useful logged out (it would show cleared
            // account data), so reuse the tab for logging back in
            window.location.replace(browser.runtime.getURL("login/index.html"));
        } catch (e) {
            console.error("Failed to logout:", e);
            setLoggingOut(false);
        }
    };

    // Handle manual sync
    const handleSync = async () => {
        setSyncing(true);
        setSyncError(null);
        try {
            const res = await sendMessage<{ success: boolean; error?: string }>({ type: "SYNC_CODES" });
            if (res && !res.success) {
                setSyncError(res.error || "Sync failed");
            } else {
                setLastSync(Date.now());
                setNow(Date.now());
            }
        } catch (e) {
            console.error("Failed to sync:", e);
            setSyncError(e instanceof Error ? e.message : "Sync failed");
        } finally {
            setSyncing(false);
        }
    };

    // Save settings
    const saveSettings = async (newSettings: Partial<ExtensionSettings>) => {
        setSaving(true);
        setSaved(false);
        setError(null);

        try {
            const response = await sendMessage<{
                success: boolean;
                error?: string;
            }>({
                type: "SET_SETTINGS",
                settings: newSettings,
            });

            if (response.success) {
                setSettings((prev) =>
                    prev ? { ...prev, ...newSettings } : null
                );
                setSaved(true);
                setTimeout(() => setSaved(false), 2000);
            } else {
                setError(response.error || "Couldn't save settings");
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : "Couldn't save settings");
        } finally {
            setSaving(false);
        }
    };

    // Handle toggle change
    const handleToggle = (key: keyof ExtensionSettings) => {
        if (!settings) return;
        const newValue = !settings[key];
        saveSettings({ [key]: newValue });
    };

    // Handle theme change with page reload to apply new theme
    const handleThemeChange = (theme: ThemeMode) => {
        if (settings?.theme === theme) return;
        saveSettings({ theme }).then(() => {
            // Reload the page to apply the new theme
            window.location.reload();
        });
    };

    // Apply accent changes live; save after the user pauses (the color
    // picker fires continuously while dragging)
    const accentSaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const handleAccentChange = (accentTheme: AccentTheme, accentCustomColor: string) => {
        applyAccent(accentTheme, accentCustomColor);
        setSettings((prev) => (prev ? { ...prev, accentTheme, accentCustomColor } : null));
        clearTimeout(accentSaveTimer.current);
        accentSaveTimer.current = setTimeout(() => {
            saveSettings({ accentTheme, accentCustomColor });
        }, 400);
    };

    // Add custom mapping
    const handleAddMapping = async () => {
        if (!newMappingDomain.trim() || !newMappingIssuer) return;

        setAddingMapping(true);
        try {
            const response = await sendMessage<{ success: boolean; error?: string }>({
                type: "ADD_CUSTOM_MAPPING",
                mapping: {
                    domain: newMappingDomain.trim().toLowerCase(),
                    issuer: newMappingIssuer,
                },
            });

            if (response.success) {
                // Refresh mappings list
                const mappingsResponse = await sendMessage<{
                    success: boolean;
                    data?: CustomDomainMapping[];
                }>({ type: "GET_CUSTOM_MAPPINGS" });

                if (mappingsResponse.success && mappingsResponse.data) {
                    setCustomMappings(mappingsResponse.data);
                }

                setNewMappingDomain("");
                setNewMappingIssuer("");
                setShowAddForm(false);
            } else {
                setError(response.error || "Couldn't add the site");
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : "Couldn't add the site");
        } finally {
            setAddingMapping(false);
        }
    };

    // Delete custom mapping
    const handleDeleteMapping = async (domain: string) => {
        try {
            const response = await sendMessage<{ success: boolean; error?: string }>({
                type: "DELETE_CUSTOM_MAPPING",
                domain,
            });

            if (response.success) {
                setCustomMappings((prev) =>
                    prev.filter((m) => m.domain.toLowerCase() !== domain.toLowerCase())
                );
            } else {
                setError(response.error || "Couldn't remove the site");
            }
        } catch (e) {
            setError(e instanceof Error ? e.message : "Couldn't remove the site");
        }
    };

    const openPinSetup = () => {
        setPinValue("");
        setPinConfirm("");
        setPinError(null);
        setShowPinSetup(true);
    };

    const handleSavePin = async () => {
        setPinError(null);
        if (pinValue.length < 4) {
            setPinError("PIN must be at least 4 digits");
            return;
        }
        if (pinValue !== pinConfirm) {
            setPinError("PINs don't match");
            return;
        }
        setPinSaving(true);
        try {
            const res = await sendMessage<{ success: boolean; error?: string }>({
                type: "SET_PIN",
                pin: pinValue,
                lockOnRestart: pinLockOnRestart,
            });
            if (res.success) {
                setHasPIN(true);
                setShowPinSetup(false);
                setPinValue("");
                setPinConfirm("");
            } else {
                setPinError(res.error || "Couldn't set the PIN");
            }
        } finally {
            setPinSaving(false);
        }
    };

    const handlePinLockOnRestart = async (newVal: boolean) => {
        setPinLockOnRestart(newVal);
        const res = await sendMessage<{ success: boolean; error?: string }>({
            type: "SET_PIN_LOCK_ON_RESTART",
            lockOnRestart: newVal,
        });
        if (res && !res.success) {
            setPinLockOnRestart(!newVal);
        }
    };

    // Filter built-in mappings based on search
    const builtInMappings = getBuiltInMappings();
    const filteredBuiltInMappings = useMemo(() => {
        if (!builtInSearch.trim()) return Object.entries(builtInMappings);

        const query = builtInSearch.toLowerCase();
        return Object.entries(builtInMappings).filter(([issuer, domains]) => {
            return (
                issuer.toLowerCase().includes(query) ||
                domains.some((d) => d.toLowerCase().includes(query))
            );
        });
    }, [builtInMappings, builtInSearch]);

    // Get unique issuers from codes for dropdown
    const uniqueIssuers = useMemo(() => {
        const issuers = new Set<string>();
        codes.forEach((code) => issuers.add(code.issuer));
        return Array.from(issuers).sort((a, b) => a.localeCompare(b));
    }, [codes]);

    if (!settings) {
        return (
            <div className="loading">Loading settings...</div>
        );
    }

    const isLoggedIn = !!authState?.isLoggedIn;
    const visibleSections = SECTIONS.filter((s) => s.id !== "account" || isLoggedIn);
    const section: SectionId =
        hashSection && visibleSections.some((s) => s.id === hashSection)
            ? hashSection
            : visibleSections[0]!.id;
    const bioLabel = biometricLabel();
    const bioTitle = bioLabel.charAt(0).toUpperCase() + bioLabel.slice(1);
    const syncMinutes = settings.syncInterval;

    const navItem = (s: { id: SectionId; label: string }) => (
        <a
            key={s.id}
            href={`#${s.id}`}
            className={`nav-item${section === s.id ? " active" : ""}`}
            aria-current={section === s.id ? "page" : undefined}
        >
            {s.label}
        </a>
    );

    return (
        <div className="options-layout">
            <nav className="options-nav" aria-label="Settings sections">
                <div className="nav-brand">
                    <Logo />
                    <span>Settings</span>
                </div>
                <div className="nav-items">
                    {visibleSections.filter((s) => s.group === "main").map(navItem)}
                    <div className="nav-divider" />
                    {visibleSections.filter((s) => s.group === "more").map(navItem)}
                </div>
                {isLoggedIn && (
                    <a href="#account" className="nav-account">
                        <span className="nav-account-label">Logged in as</span>
                        <span className="nav-account-email">{authState?.email || "Unknown"}</span>
                        {lastSync && <span className="nav-account-label">Synced {formatAgo(lastSync, now)}</span>}
                    </a>
                )}
            </nav>

            <main className="options-main">
                {section === "account" && isLoggedIn && (
                    <Section title="Account" description="Your Ente account and code sync.">
                        <Card>
                            <Row title="Logged in as" description={authState?.email || "Unknown"}>
                                <button className="danger-button" onClick={handleLogout} disabled={loggingOut}>
                                    {loggingOut ? "Logging out..." : "Log out"}
                                </button>
                            </Row>
                        </Card>
                        <Card>
                            <Row
                                title="Sync codes"
                                description={
                                    (lastSync ? `Last synced ${formatAgo(lastSync, now)}. ` : "") +
                                    `Codes sync every ${syncMinutes} ${syncMinutes === 1 ? "minute" : "minutes"} while Duckey is unlocked.`
                                }
                            >
                                <button className="secondary-button" onClick={handleSync} disabled={syncing}>
                                    {syncing ? "Syncing..." : "Sync now"}
                                </button>
                            </Row>
                            {syncError && <p className="row-error">{syncError}</p>}
                        </Card>
                    </Section>
                )}

                {section === "autofill" && (
                    <Section title="Autofill" description="How Duckey fills 2FA codes on sites.">
                        <Card>
                            <Row title="Show autofill icon in code fields" description="Click it to pick a code.">
                                <Switch
                                    label="Show autofill icon in code fields"
                                    checked={settings.showAutofillIcon}
                                    onChange={() => handleToggle("showAutofillIcon")}
                                />
                            </Row>
                            <Row
                                title="Fill automatically when one code matches"
                                description="When off, the code list opens instead so you choose, and you can search all your codes if none match."
                            >
                                <Switch
                                    label="Fill automatically when one code matches"
                                    checked={settings.autoFillSingleMatch}
                                    onChange={() => handleToggle("autoFillSingleMatch")}
                                />
                            </Row>
                            <Row
                                title="Submit after filling"
                                description="Signs you in without a final click. Turn off to check the code and the site first."
                            >
                                <Switch
                                    label="Submit after filling"
                                    checked={settings.autoSubmit}
                                    onChange={() => handleToggle("autoSubmit")}
                                />
                            </Row>
                        </Card>
                    </Section>
                )}

                {section === "lock" && (
                    <Section
                        title="Lock & unlock"
                        description="When Duckey locks, and quicker ways to unlock it. Your Ente password always works."
                    >
                        <Card>
                            <Row title="Lock automatically" description="You can always lock from the popup." htmlFor="vault-timeout">
                                <select
                                    id="vault-timeout"
                                    className="select-input"
                                    value={settings.vaultTimeout}
                                    onChange={(e) =>
                                        saveSettings({ vaultTimeout: e.target.value as VaultTimeout })
                                    }
                                >
                                    <option value="never">Never</option>
                                    <option value="onRestart">When the browser restarts</option>
                                    <option value="onSystemLock">When your computer locks</option>
                                    <option value="5">After 5 minutes</option>
                                    <option value="15">After 15 minutes</option>
                                    <option value="60">After 1 hour</option>
                                    <option value="240">After 4 hours</option>
                                </select>
                            </Row>
                        </Card>

                        {authState?.isUnlocked ? (
                            <Card>
                                <Row
                                    title="Unlock with a PIN"
                                    badge={hasPIN ? "On" : undefined}
                                    description="4–8 digits instead of your Ente password. Stored only on this device, never sent to Ente."
                                >
                                    {!showPinSetup && (
                                        <div className="button-row">
                                            {hasPIN ? (
                                                <>
                                                    <button className="secondary-button" onClick={openPinSetup}>
                                                        Change PIN
                                                    </button>
                                                    <button
                                                        className="danger-button"
                                                        onClick={async () => {
                                                            await sendMessage({ type: "REMOVE_PIN" });
                                                            setHasPIN(false);
                                                        }}
                                                    >
                                                        Turn off
                                                    </button>
                                                </>
                                            ) : (
                                                <button className="primary-button" onClick={openPinSetup}>
                                                    Set up
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </Row>
                                {settings.vaultTimeout === "never" && hasPIN && !showPinSetup && (
                                    <p className="row-note">
                                        Lock automatically is set to Never, so the PIN is only asked for after you lock from the popup.
                                    </p>
                                )}
                                {showPinSetup && (
                                    <div className="row-form">
                                        <div className="pin-inputs">
                                            <input
                                                type="password"
                                                inputMode="numeric"
                                                className="form-input"
                                                placeholder="PIN (4–8 digits)"
                                                aria-label="PIN"
                                                value={pinValue}
                                                onChange={(e) => setPinValue(e.target.value.replace(/\D/g, "").slice(0, 8))}
                                                autoFocus
                                                autoComplete="new-password"
                                            />
                                            <input
                                                type="password"
                                                inputMode="numeric"
                                                className="form-input"
                                                placeholder="Confirm PIN"
                                                aria-label="Confirm PIN"
                                                value={pinConfirm}
                                                onChange={(e) => setPinConfirm(e.target.value.replace(/\D/g, "").slice(0, 8))}
                                                autoComplete="new-password"
                                            />
                                        </div>
                                        {pinError && <p className="row-error">{pinError}</p>}
                                        <div className="form-actions">
                                            <button className="cancel-button" onClick={() => setShowPinSetup(false)}>
                                                Cancel
                                            </button>
                                            <button className="primary-button" disabled={pinSaving} onClick={handleSavePin}>
                                                {pinSaving ? "Saving..." : "Save PIN"}
                                            </button>
                                        </div>
                                    </div>
                                )}
                                {(hasPIN || showPinSetup) && (
                                    <Row
                                        sub
                                        title="Ask for your Ente password after a browser restart"
                                        badge="Recommended"
                                        description="The PIN then only works until you close the browser."
                                    >
                                        <Switch
                                            label="Ask for your Ente password after a browser restart"
                                            checked={pinLockOnRestart}
                                            onChange={() =>
                                                // While the form is open the choice is saved with the PIN
                                                showPinSetup
                                                    ? setPinLockOnRestart(!pinLockOnRestart)
                                                    : handlePinLockOnRestart(!pinLockOnRestart).catch(console.error)
                                            }
                                        />
                                    </Row>
                                )}
                            </Card>
                        ) : (
                            <Card>
                                <Row
                                    title="Unlock with a PIN"
                                    badge={hasPIN ? "On" : undefined}
                                    description="Unlock Duckey to set up or change a PIN."
                                />
                            </Card>
                        )}

                        {/* Turning on needs the unlocked master key; turning off doesn't */}
                        {(biometric || (authState?.isUnlocked && biometricAvailable)) && (
                            <Card>
                                <Row
                                    title={`Unlock with ${bioLabel}`}
                                    badge={biometric ? "On" : undefined}
                                    description={`Uses this device's sign-in. Your key never leaves this device and is never sent to Ente.${
                                        biometric ? "" : ` ${bioTitle} may ask you to confirm twice while setting up.`
                                    }`}
                                >
                                    {biometric ? (
                                        <button
                                            className="danger-button"
                                            onClick={() => handleDisableBiometric().catch(console.error)}
                                        >
                                            Turn off
                                        </button>
                                    ) : (
                                        <button
                                            className="primary-button"
                                            disabled={biometricBusy}
                                            onClick={() => handleEnableBiometric().catch(console.error)}
                                        >
                                            {biometricBusy ? `Waiting for ${bioLabel}...` : "Set up"}
                                        </button>
                                    )}
                                </Row>
                                {biometricError && <p className="row-error">{biometricError}</p>}
                            </Card>
                        )}
                    </Section>
                )}

                {section === "sites" && (
                    <Section
                        title="Site matching"
                        description="Tell Duckey which code belongs to a site when it can't work it out. A domain covers its subdomains too."
                    >
                        <Card>
                            <div className="card-header">
                                <h2>Your sites</h2>
                                {!showAddForm && (
                                    <button className="primary-button" onClick={() => setShowAddForm(true)}>
                                        Add site
                                    </button>
                                )}
                            </div>

                            {showAddForm && (
                                <div className="row-form add-mapping-form">
                                    <input
                                        type="text"
                                        placeholder="Domain, like mycompany.okta.com"
                                        aria-label="Domain"
                                        value={newMappingDomain}
                                        onChange={(e) => setNewMappingDomain(e.target.value)}
                                        className="form-input"
                                        autoFocus
                                    />
                                    <SearchableSelect
                                        options={uniqueIssuers}
                                        value={newMappingIssuer}
                                        onChange={setNewMappingIssuer}
                                        placeholder="Choose a code"
                                    />
                                    <div className="form-actions">
                                        <button
                                            className="cancel-button"
                                            onClick={() => {
                                                setShowAddForm(false);
                                                setNewMappingDomain("");
                                                setNewMappingIssuer("");
                                            }}
                                        >
                                            Cancel
                                        </button>
                                        <button
                                            className="primary-button"
                                            onClick={handleAddMapping}
                                            disabled={addingMapping || !newMappingDomain.trim() || !newMappingIssuer}
                                        >
                                            {addingMapping ? "Saving..." : "Save"}
                                        </button>
                                    </div>
                                </div>
                            )}

                            {customMappings.length === 0 ? (
                                !showAddForm && <p className="empty-state">No sites added yet.</p>
                            ) : (
                                <table className="mapping-table">
                                    <thead>
                                        <tr>
                                            <th scope="col">Site</th>
                                            <th scope="col">Uses code from</th>
                                            <th scope="col"><span className="visually-hidden">Actions</span></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {[...customMappings]
                                            .sort((a, b) => b.createdAt - a.createdAt)
                                            .map((mapping) => (
                                                <tr key={mapping.domain}>
                                                    <td className="mapping-domain">{mapping.domain}</td>
                                                    <td>{mapping.issuer}</td>
                                                    <td className="mapping-actions">
                                                        <button
                                                            className="link-button danger"
                                                            onClick={() => handleDeleteMapping(mapping.domain)}
                                                            aria-label={`Remove ${mapping.domain}`}
                                                        >
                                                            Remove
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))}
                                    </tbody>
                                </table>
                            )}
                        </Card>

                        <Card>
                            <button
                                className="card-header collapse-toggle"
                                onClick={() => setShowBuiltIn(!showBuiltIn)}
                                aria-expanded={showBuiltIn}
                            >
                                <h2>Built-in sites ({Object.keys(builtInMappings).length})</h2>
                                <svg
                                    width="18"
                                    height="18"
                                    viewBox="0 0 24 24"
                                    fill="currentColor"
                                    aria-hidden="true"
                                    style={{ transform: showBuiltIn ? "rotate(180deg)" : "none", transition: "transform 0.2s" }}
                                >
                                    <path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6z" />
                                </svg>
                            </button>

                            {showBuiltIn && (
                                <div className="builtin-body">
                                    <input
                                        type="search"
                                        placeholder="Search built-in sites"
                                        aria-label="Search built-in sites"
                                        value={builtInSearch}
                                        onChange={(e) => setBuiltInSearch(e.target.value)}
                                        className="form-input"
                                    />
                                    <div className="builtin-list">
                                        {filteredBuiltInMappings.map(([issuer, domains]) => {
                                            const isExpanded = expandedBuiltIn === issuer;
                                            return (
                                                <button
                                                    key={issuer}
                                                    className={`builtin-item${isExpanded ? " expanded" : ""}`}
                                                    onClick={() => setExpandedBuiltIn(isExpanded ? null : issuer)}
                                                    aria-expanded={isExpanded}
                                                >
                                                    <span className="builtin-issuer">{issuer}</span>
                                                    {isExpanded ? (
                                                        <span className="builtin-domains-expanded">
                                                            {domains.map((domain) => (
                                                                <span key={domain} className="domain-tag">
                                                                    {domain}
                                                                </span>
                                                            ))}
                                                        </span>
                                                    ) : (
                                                        <span className="builtin-domains">{domains.join(", ")}</span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                        {filteredBuiltInMappings.length === 0 && (
                                            <p className="empty-state">No matches.</p>
                                        )}
                                    </div>
                                </div>
                            )}
                        </Card>
                    </Section>
                )}

                {section === "appearance" && (
                    <Section title="Appearance">
                        <Card>
                            <Row title="Mode">
                                <div className="segmented" role="radiogroup" aria-label="Mode">
                                    {(["system", "light", "dark"] as ThemeMode[]).map((mode) => (
                                        <button
                                            key={mode}
                                            role="radio"
                                            aria-checked={settings.theme === mode}
                                            className={settings.theme === mode ? "active" : ""}
                                            onClick={() => handleThemeChange(mode)}
                                        >
                                            {mode === "system" ? "System" : mode === "light" ? "Light" : "Dark"}
                                        </button>
                                    ))}
                                </div>
                            </Row>
                            <Row title="Accent color">
                                <AccentPicker
                                    accent={settings.accentTheme}
                                    customColor={settings.accentCustomColor}
                                    onChange={handleAccentChange}
                                />
                            </Row>
                        </Card>
                    </Section>
                )}

                {section === "advanced" && (
                    <Section title="Advanced">
                        <Card>
                            <Row
                                title="Offer to report missed fields"
                                description="Asks when Duckey seems to miss a code field or pick the wrong one. It checks on your device and sends nothing unless you report."
                            >
                                <Switch
                                    label="Offer to report missed fields"
                                    checked={settings.suggestDetectionReports}
                                    onChange={() => handleToggle("suggestDetectionReports")}
                                />
                            </Row>
                            <div className="row-extra">
                                <button
                                    className="link-button"
                                    onClick={() => setShowReportDetails(!showReportDetails)}
                                    aria-expanded={showReportDetails}
                                >
                                    {showReportDetails ? "Hide details" : "Learn more"}
                                </button>
                                {showReportDetails && (
                                    <p className="row-note">
                                        It asks at most 3 times a day. Once you answer, it waits a week before asking on
                                        that site again, or never after you report or choose "Don't ask on this site".
                                    </p>
                                )}
                                {mutedReportSites > 0 && (
                                    <p className="row-note inline">
                                        Muted on {mutedReportSites} {mutedReportSites === 1 ? "site" : "sites"}.
                                        <button className="link-button" onClick={resetReportSuggestions}>
                                            Ask again everywhere
                                        </button>
                                    </p>
                                )}
                            </div>
                        </Card>

                        <h2 className="subsection-title">Self-hosted server</h2>
                        <Card>
                            <Row
                                stacked
                                title="Server URL"
                                description="Leave empty to use Ente Cloud."
                                htmlFor="server-url"
                            >
                                <input
                                    id="server-url"
                                    type="url"
                                    className="form-input"
                                    placeholder="https://api.ente.io"
                                    value={settings.serverUrl || ""}
                                    onChange={(e) => {
                                        const newUrl = e.target.value;
                                        setSettings((prev) => (prev ? { ...prev, serverUrl: newUrl } : null));
                                    }}
                                    onBlur={() => saveSettings({ serverUrl: settings.serverUrl || "" })}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") saveSettings({ serverUrl: settings.serverUrl || "" });
                                    }}
                                />
                            </Row>
                            <Row
                                stacked
                                title="Accounts app URL"
                                description="Used for passkeys. Leave empty to use the one your server provides."
                                htmlFor="accounts-url"
                            >
                                <input
                                    id="accounts-url"
                                    type="url"
                                    className="form-input"
                                    placeholder="Provided by your server"
                                    value={settings.accountsUrl || ""}
                                    onChange={(e) => {
                                        const newUrl = e.target.value;
                                        setSettings((prev) => (prev ? { ...prev, accountsUrl: newUrl } : null));
                                    }}
                                    onBlur={() => saveSettings({ accountsUrl: settings.accountsUrl || "" })}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") saveSettings({ accountsUrl: settings.accountsUrl || "" });
                                    }}
                                />
                            </Row>
                        </Card>
                    </Section>
                )}

                {section === "about" && (
                    <Section title="About">
                        <Card>
                            <Row title="Duckey" description={`Version ${getExtensionVersion()}. Independent and open source; not made by Ente.`} />
                            <LinkRow href={WELCOME_URL} title="Getting started guide" />
                            <LinkRow href={REPO_URL} title="Source code on GitHub" />
                            <LinkRow href={NEW_ISSUE_URL} title="Report an issue" />
                            <LinkRow href="https://ente.io" title="ente.io" />
                            <LinkRow href={getReviewUrl()} title="Leave a review" />
                        </Card>
                    </Section>
                )}
            </main>

            <div className="status-toast" role="status" aria-live="polite">
                {error ? (
                    <span className="error">{error}</span>
                ) : saving ? (
                    <span className="saving">Saving...</span>
                ) : saved ? (
                    <span className="saved">Saved</span>
                ) : null}
            </div>
        </div>
    );
};

const Section: React.FC<{ title: string; description?: string; children: React.ReactNode }> = ({
    title,
    description,
    children,
}) => (
    <section className="settings-section">
        <header className="section-header">
            <h1>{title}</h1>
            {description && <p>{description}</p>}
        </header>
        {children}
    </section>
);

const Card: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="settings-card">{children}</div>;

const Row: React.FC<{
    title: string;
    description?: string;
    badge?: string;
    htmlFor?: string;
    stacked?: boolean;
    sub?: boolean;
    children?: React.ReactNode;
}> = ({ title, description, badge, htmlFor, stacked, sub, children }) => (
    <div className={`setting-row${stacked ? " stacked" : ""}${sub ? " sub" : ""}`}>
        <div className="setting-info">
            <div className="setting-title">
                {htmlFor ? <label htmlFor={htmlFor}>{title}</label> : <span>{title}</span>}
                {badge && <span className="badge">{badge}</span>}
            </div>
            {description && <p>{description}</p>}
        </div>
        {children && <div className="setting-control">{children}</div>}
    </div>
);

const Switch: React.FC<{ label: string; checked: boolean; onChange: () => void }> = ({ label, checked, onChange }) => (
    <label className="toggle">
        <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={onChange} />
        <span className="toggle-slider" aria-hidden="true"></span>
    </label>
);

const LinkRow: React.FC<{ href: string; title: string }> = ({ href, title }) => (
    <a className="setting-row link-row" href={href} target="_blank" rel="noopener noreferrer">
        <span className="setting-title">{title}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
        </svg>
    </a>
);

// Logo component - Duckey duck-key mark
const Logo: React.FC = () => (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect width="24" height="24" rx="5.25" style={{ fill: "var(--accent)" }} />
        <path d="M6.75 10.5C4.13 9.94 1.69 10.5 1.69 12C1.69 13.5 4.13 14.06 6.75 13.5Z" fill="#F7A325" />
        <path d="M11.25 10.31H21A.75.75 0 0 1 21.75 11.06V12.56A.75.75 0 0 1 21 13.31H20.25V15.75A.56.56 0 0 1 19.69 16.31H18.56A.56.56 0 0 1 18 15.75V13.31H16.88V14.81A.56.56 0 0 1 16.31 15.38H15.19A.56.56 0 0 1 14.63 14.81V13.31H11.25Z" fill="#FFF6E0" />
        <circle cx="9" cy="11.81" r="5.06" fill="#FFF6E0" />
        <circle cx="9.38" cy="10.31" r="0.94" fill="#0A5048" />
    </svg>
);
