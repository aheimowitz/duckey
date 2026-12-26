/**
 * Inline autofill icon and dropdown component.
 * Appears inside the MFA input field like LastPass.
 * Renders in a Shadow DOM for style isolation.
 */
import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import { liveOtp } from "@shared/autofill-code";
import { prettyFormatCode } from "@shared/code";
import { ACCENT_COLORS, getResolvedAccentColor, getResolvedTheme } from "@shared/useTheme";
import { renderDuckeyIconDataUrl } from "@shared/icon";
import { browser, sendMessage } from "@shared/browser";
import type { AutofillAuthState, AutofillCode, DetectionProblem } from "@shared/types";
import { placeMenu, watchMenu } from "./menuGuard";
import { answerReportSuggestion } from "./reportSuggestions";

type ResolvedTheme = "light" | "dark";

// Theme color definitions
const themeColors = {
    dark: {
        background: "#1B1B1B",
        backgroundHover: "#252525",
        textPrimary: "#FFFFFF",
        textMuted: "rgba(255, 255, 255, 0.70)",
        textFaint: "rgba(255, 255, 255, 0.50)",
        stroke: "rgba(255, 255, 255, 0.12)",
        success: "#4CAF50",
    },
    light: {
        background: "#FFFFFF",
        backgroundHover: "#F5F5F5",
        textPrimary: "#000000",
        textMuted: "rgba(0, 0, 0, 0.60)",
        textFaint: "rgba(0, 0, 0, 0.50)",
        stroke: "rgba(0, 0, 0, 0.12)",
        success: "#4CAF50",
    },
};

interface DropdownProps {
    matches: AutofillCode[];
    onFill: (code: string, remember: boolean) => void;
    onClose: () => void;
    /** The user opened the menu from its icon */
    openedByUser: boolean;
    /** Offer to always use this field on this site */
    canRemember: boolean;
    theme: ResolvedTheme;
    accentColor: string;
    /** "Hide codes" setting: show dots until the eye button is clicked */
    hideCodes: boolean;
}

/** How long a hidden code stays visible once shown, as in the toolbar popup */
const REVEAL_MS = 10_000;

/** Dots in place of a code's characters, grouped like the code */
const maskCode = (otp: string): string => prettyFormatCode("0".repeat(otp.length)).replace(/0/g, "\u2022");

const Dropdown: React.FC<DropdownProps> = ({
    matches,
    onFill,
    onClose,
    openedByUser,
    canRemember,
    theme,
    accentColor,
    hideCodes,
}) => {
    const [remember, setRemember] = useState(false);
    // Codes arrive finished from the background; refreshed once one rolls over
    const [codes, setCodes] = useState<AutofillCode[]>(matches);
    const [now, setNow] = useState(() => Date.now());
    // The hidden code shown with the eye button, if any
    const [revealedId, setRevealedId] = useState<string | null>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);

    // Hide a shown code again after a while
    useEffect(() => {
        if (!revealedId) return;
        const timer = setTimeout(() => setRevealedId(null), REVEAL_MS);
        return () => clearTimeout(timer);
    }, [revealedId]);

    // Tick every second for the countdown and rollover
    useEffect(() => {
        const interval = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(interval);
    }, []);

    // Once a code rolls over, the next one is shown while fresh ones are fetched
    const stale = codes.some((code) => liveOtp(code, now).stale);
    useEffect(() => {
        if (!stale) return;
        let cancelled = false;
        sendMessage<{ success: boolean; data?: { codes: AutofillCode[] } }>({ type: "GET_AUTOFILL_CODES" })
            .then((response) => {
                if (!cancelled && response?.success && response.data) setCodes(response.data.codes);
            })
            .catch(() => {
                // Keep showing the next code until it expires too
            });
        return () => {
            cancelled = true;
        };
    }, [stale]);

    // Close on outside click
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                onClose();
            }
        };

        const timeoutId = setTimeout(() => {
            document.addEventListener("mousedown", handleClickOutside, false);
        }, 100);

        return () => {
            clearTimeout(timeoutId);
            document.removeEventListener("mousedown", handleClickOutside, false);
        };
    }, [onClose]);

    // Picking a code for a site no code matches happens in the toolbar popup,
    // which a page can't hide or draw over to trick the user into clicking
    const pickInDuckey = useCallback(() => {
        sendMessage({ type: "OPEN_POPUP", pick: true, rememberField: remember }).catch(() => {
            // Background unavailable; the toolbar icon still works
        });
        onClose();
    }, [onClose, remember]);

    const guardRef = useRef<ReturnType<typeof watchMenu> | null>(null);
    useEffect(() => {
        const guard = watchMenu(shadowHost!, dropdownRef.current!, openedByUser);
        guardRef.current = guard;
        return guard.stop;
    }, [openedByUser]);

    // Fill a matching code
    const fillMatch = useCallback((code: AutofillCode, item: Element) => {
        // The user may not have seen what they clicked: let them pick it there
        if (!guardRef.current?.isSettled(item)) return pickInDuckey();
        const { otp } = liveOtp(code);
        if (otp) onFill(otp, remember);
    }, [onFill, remember, pickInDuckey]);

    const colors = { ...themeColors[theme], accent: accentColor };

    const styles: Record<string, React.CSSProperties> = {
        dropdown: {
            position: "absolute",
            top: "100%",
            right: 0,
            marginTop: "4px",
            minWidth: "300px",
            maxWidth: "340px",
            backgroundColor: colors.background,
            borderRadius: "8px",
            boxShadow: "0 4px 20px rgba(0, 0, 0, 0.3)",
            border: `1px solid ${colors.stroke}`,
            overflow: "hidden",
            zIndex: 2147483647,
            // Pages can redefine any named font, and with it what the menu says
            fontFamily: "system-ui, sans-serif",
        },
        header: {
            display: "flex",
            alignItems: "center",
            padding: "12px 16px",
            borderBottom: `1px solid ${colors.stroke}`,
            gap: "8px",
            backgroundColor: colors.background,
        },
        headerText: {
            fontSize: "14px",
            fontWeight: 600,
            color: colors.textPrimary,
            flex: 1,
        },
        list: {
            maxHeight: "280px",
            overflowY: "auto",
            padding: "8px",
        },
        item: {
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 16px",
            cursor: "pointer",
            transition: "background-color 0.15s",
            borderRadius: "8px",
            marginBottom: "4px",
            backgroundColor: "transparent",
        },
        itemInfo: {
            flex: 1,
            minWidth: 0,
            marginRight: "16px",
        },
        issuer: {
            fontSize: "15px",
            fontWeight: 600,
            color: colors.textPrimary,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
            marginBottom: "2px",
        },
        account: {
            fontSize: "13px",
            fontWeight: 500,
            color: colors.textFaint,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
        },
        eyeButton: {
            background: "none",
            border: "none",
            cursor: "pointer",
            padding: "4px",
            marginRight: "8px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: colors.textMuted,
            flexShrink: 0,
        },
        otpContainer: {
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: "4px",
        },
        otp: {
            fontSize: "18px",
            fontWeight: 600,
            color: colors.textPrimary,
            letterSpacing: "0.02em",
        },
        progressBarContainer: {
            width: "50px",
            height: "3px",
            backgroundColor: colors.stroke,
            borderRadius: "2px",
            overflow: "hidden",
        },
        progressBar: {
            height: "100%",
            backgroundColor: colors.accent,
            transition: "width 1s linear",
        },
        empty: {
            padding: "24px 16px",
            textAlign: "center",
            color: colors.textFaint,
            fontSize: "14px",
            fontWeight: 500,
        },
        remember: {
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "12px 16px",
            borderTop: `1px solid ${colors.stroke}`,
            fontSize: "13px",
            color: colors.textMuted,
            cursor: "pointer",
        },
        rememberBox: {
            width: "16px",
            height: "16px",
            margin: 0,
            flexShrink: 0,
            accentColor: colors.accent,
            cursor: "pointer",
        },
        rememberText: {
            minWidth: 0,
            overflowWrap: "anywhere",
        },
        searchAllButton: {
            display: "block",
            width: "calc(100% - 32px)",
            margin: "0 16px 16px",
            padding: "10px 16px",
            fontSize: "14px",
            fontWeight: 600,
            color: "#FFFFFF",
            backgroundColor: colors.accent,
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
            textAlign: "center",
        },
    };

    // Render matches view (default)
    return (
        <div ref={dropdownRef} style={styles.dropdown}>
            <div style={styles.header}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <rect width="24" height="24" rx="5.25" fill={colors.accent} />
                    <path d="M6.75 10.5C4.13 9.94 1.69 10.5 1.69 12C1.69 13.5 4.13 14.06 6.75 13.5Z" fill="#F7A325" />
                    <path d="M11.25 10.31H21A.75.75 0 0 1 21.75 11.06V12.56A.75.75 0 0 1 21 13.31H20.25V15.75A.56.56 0 0 1 19.69 16.31H18.56A.56.56 0 0 1 18 15.75V13.31H16.88V14.81A.56.56 0 0 1 16.31 15.38H15.19A.56.56 0 0 1 14.63 14.81V13.31H11.25Z" fill="#FFF6E0" />
                    <circle cx="9" cy="11.81" r="5.06" fill="#FFF6E0" />
                    <circle cx="9.38" cy="10.31" r="0.94" fill="#0A5048" />
                </svg>
                <span style={styles.headerText}>Duckey</span>
            </div>
            <div style={styles.list}>
                {codes.length === 0 ? (
                    <div style={styles.empty}>No code is linked to this site yet</div>
                ) : (
                    codes.map((code) => {
                        const live = liveOtp(code, now);
                        const masked = hideCodes && revealedId !== code.id;
                        return (
                        <div
                            key={code.id}
                            style={styles.item}
                            onMouseDown={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                fillMatch(code, e.currentTarget);
                            }}
                            onMouseEnter={(e) => {
                                (e.currentTarget as HTMLDivElement).style.backgroundColor = colors.backgroundHover;
                            }}
                            onMouseLeave={(e) => {
                                (e.currentTarget as HTMLDivElement).style.backgroundColor = "transparent";
                            }}
                        >
                            <div style={styles.itemInfo}>
                                <div style={styles.issuer}>{code.issuer}</div>
                                {code.account && (
                                    <div style={styles.account}>{code.account}</div>
                                )}
                            </div>
                            {hideCodes && (
                                <button
                                    style={styles.eyeButton}
                                    onMouseDown={(e) => {
                                        // Show or hide only; don't fill
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setRevealedId(masked ? code.id : null);
                                    }}
                                    title={masked ? "Show code" : "Hide code"}
                                    aria-label={masked ? "Show code" : "Hide code"}
                                >
                                    {masked ? <EyeIcon /> : <EyeOffIcon />}
                                </button>
                            )}
                            <div style={styles.otpContainer}>
                                <div
                                    style={styles.otp}
                                    role={masked ? "img" : undefined}
                                    aria-label={masked ? "Hidden code" : undefined}
                                >
                                    {masked ? maskCode(live.otp) : prettyFormatCode(live.otp)}
                                </div>
                                <div style={styles.progressBarContainer}>
                                    <div
                                        style={{
                                            ...styles.progressBar,
                                            width: `${live.progress * 100}%`,
                                        }}
                                    />
                                </div>
                            </div>
                        </div>
                        );
                    })
                )}
            </div>
            {canRemember && matches.length > 0 && (
                // Kept from the document's outside-click handler, which sees
                // clicks in here as clicks on the shadow host
                <label style={styles.remember} onMouseDown={(e) => e.stopPropagation()}>
                    <input
                        type="checkbox"
                        style={styles.rememberBox}
                        checked={remember}
                        onChange={(e) => setRemember(e.target.checked)}
                    />
                    <span style={styles.rememberText}>Always use this field on {window.location.hostname}</span>
                </label>
            )}
            {matches.length === 0 && (
                <button
                    style={styles.searchAllButton}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        pickInDuckey();
                    }}
                >
                    Pick a code for this site
                </button>
            )}
        </div>
    );
};

interface AuthPromptDropdownProps {
    needsLogin: boolean;
    onClose: () => void;
    theme: ResolvedTheme;
    accentColor: string;
}

const AuthPromptDropdown: React.FC<AuthPromptDropdownProps> = ({
    needsLogin,
    onClose,
    theme,
    accentColor,
}) => {
    const dropdownRef = useRef<HTMLDivElement>(null);

    // Close on outside click
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                onClose();
            }
        };
        const timeoutId = setTimeout(() => {
            document.addEventListener("mousedown", handleClickOutside, false);
        }, 100);
        return () => {
            clearTimeout(timeoutId);
            document.removeEventListener("mousedown", handleClickOutside, false);
        };
    }, [onClose]);

    const handleAction = async () => {
        if (needsLogin) {
            await sendMessage({ type: "OPEN_LOGIN_PAGE" });
        } else {
            await sendMessage({ type: "OPEN_POPUP" });
        }
        onClose();
    };

    const colors = { ...themeColors[theme], accent: accentColor };

    const styles: Record<string, React.CSSProperties> = {
        dropdown: {
            position: "absolute",
            top: "100%",
            right: 0,
            marginTop: "4px",
            minWidth: "280px",
            maxWidth: "320px",
            backgroundColor: colors.background,
            borderRadius: "8px",
            boxShadow: "0 4px 20px rgba(0, 0, 0, 0.3)",
            border: `1px solid ${colors.stroke}`,
            overflow: "hidden",
            zIndex: 2147483647,
            fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        },
        header: {
            display: "flex",
            alignItems: "center",
            padding: "12px 16px",
            borderBottom: `1px solid ${colors.stroke}`,
            gap: "8px",
            backgroundColor: colors.background,
        },
        headerText: {
            fontSize: "14px",
            fontWeight: 600,
            color: colors.textPrimary,
            flex: 1,
        },
        body: {
            padding: "16px",
            display: "flex",
            flexDirection: "column",
            gap: "12px",
        },
        message: {
            fontSize: "13px",
            color: colors.textMuted,
            lineHeight: 1.45,
            margin: 0,
        },
        button: {
            width: "100%",
            padding: "10px 16px",
            fontSize: "14px",
            fontWeight: 600,
            color: "#FFFFFF",
            backgroundColor: colors.accent,
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
        },
    };

    return (
        <div ref={dropdownRef} style={styles.dropdown}>
            <div style={styles.header}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                    <rect width="24" height="24" rx="5.25" fill={colors.accent} />
                    <path d="M6.75 10.5C4.13 9.94 1.69 10.5 1.69 12C1.69 13.5 4.13 14.06 6.75 13.5Z" fill="#F7A325" />
                    <path d="M11.25 10.31H21A.75.75 0 0 1 21.75 11.06V12.56A.75.75 0 0 1 21 13.31H20.25V15.75A.56.56 0 0 1 19.69 16.31H18.56A.56.56 0 0 1 18 15.75V13.31H16.88V14.81A.56.56 0 0 1 16.31 15.38H15.19A.56.56 0 0 1 14.63 14.81V13.31H11.25Z" fill="#FFF6E0" />
                    <circle cx="9" cy="11.81" r="5.06" fill="#FFF6E0" />
                    <circle cx="9.38" cy="10.31" r="0.94" fill="#0A5048" />
                </svg>
                <span style={styles.headerText}>
                    {needsLogin ? "Duckey" : "Vault Locked"}
                </span>
            </div>
            <div style={styles.body}>
                <p style={styles.message}>
                    {needsLogin
                        ? "Log in to your Ente account to autofill 2FA codes."
                        : "Vault Locked — Click to unlock in extension"}
                </p>
                <button
                    type="button"
                    style={styles.button}
                    onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleAction();
                    }}
                >
                    {needsLogin ? "Log in" : "Unlock Vault"}
                </button>
            </div>
        </div>
    );
};

const SUGGESTION_TEXT: Record<DetectionProblem, { title: string; message: string }> = {
    "auto-fill-loop": {
        title: "Auto-fill paused",
        message:
            "Duckey filled this field several times in a row, so it may be the wrong field. Click the icon to fill a code yourself, or report the field so detection can be fixed.",
    },
    "missed-field": {
        title: "Did Duckey miss this field?",
        message:
            "You entered a code here, but Duckey didn't recognize this as a code field. If it's a code from your authenticator, reporting the field helps fix detection.",
    },
    "wrong-field": {
        title: "Wrong field?",
        message:
            "Duckey filled a code here, but this field looks like it wanted something else. Reporting it helps fix detection.",
    },
};

/** How a suggestion card was closed */
type SuggestionClose = "reported" | "remembered" | "not-now" | "never";

interface ReportSuggestionCardProps {
    problem: DetectionProblem;
    onClose: (how: SuggestionClose) => void;
    /** Remember this field; resolves false if it couldn't be saved */
    onRemember?: () => Promise<boolean>;
    theme: ResolvedTheme;
    accentColor: string;
    /** In its own host next to a field, rather than under the autofill icon */
    standalone?: boolean;
}

/**
 * Offers to open the "Report a problem" page when Duckey notices it probably
 * missed a field, picked the wrong one, or kept filling one. Reporting only
 * opens the report page for the user to review; nothing is sent from here.
 */
const ReportSuggestionCard: React.FC<ReportSuggestionCardProps> = ({
    problem,
    onClose,
    onRemember,
    theme,
    accentColor,
    standalone = false,
}) => {
    const promptRef = useRef<HTMLDivElement>(null);
    const [rememberResult, setRememberResult] = useState<"saved" | "failed" | null>(null);

    // Close on outside click
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            const prompt = promptRef.current;
            if (!prompt) return;
            // The shadow root is closed, so clicks inside it reach the document
            // retargeted to its host; those aren't outside clicks
            const host = (prompt.getRootNode() as ShadowRoot).host;
            if (e.target !== host && !prompt.contains(e.target as Node)) {
                onClose(rememberResult === "saved" ? "remembered" : "not-now");
            }
        };
        const timeoutId = setTimeout(() => {
            document.addEventListener("mousedown", handleClickOutside, false);
        }, 100);
        return () => {
            clearTimeout(timeoutId);
            document.removeEventListener("mousedown", handleClickOutside, false);
        };
    }, [onClose, rememberResult]);

    const colors = { ...themeColors[theme], accent: accentColor };

    const styles: Record<string, React.CSSProperties> = {
        prompt: {
            ...(standalone
                ? { position: "relative" }
                : { position: "absolute", top: "100%", right: 0, marginTop: "4px" }),
            boxSizing: "border-box",
            width: "280px",
            padding: "14px 16px",
            display: "flex",
            flexDirection: "column",
            gap: "12px",
            backgroundColor: colors.background,
            borderRadius: "8px",
            boxShadow: "0 4px 20px rgba(0, 0, 0, 0.3)",
            border: `1px solid ${colors.stroke}`,
            zIndex: 2147483647,
            fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        },
        title: {
            fontSize: "14px",
            fontWeight: 600,
            color: colors.textPrimary,
            margin: 0,
        },
        message: {
            fontSize: "13px",
            color: colors.textMuted,
            lineHeight: 1.45,
            margin: 0,
        },
        actions: {
            display: "flex",
            gap: "8px",
        },
        primary: {
            flex: 1,
            padding: "8px 12px",
            fontSize: "13px",
            fontWeight: 600,
            color: "#FFFFFF",
            backgroundColor: colors.accent,
            border: "none",
            borderRadius: "6px",
            cursor: "pointer",
        },
        link: {
            alignSelf: "flex-start",
            padding: 0,
            fontSize: "12px",
            color: colors.textMuted,
            backgroundColor: "transparent",
            border: "none",
            textDecoration: "underline",
            cursor: "pointer",
        },
        secondary: {
            padding: "8px 12px",
            fontSize: "13px",
            fontWeight: 500,
            color: colors.textPrimary,
            backgroundColor: "transparent",
            border: `1px solid ${colors.stroke}`,
            borderRadius: "6px",
            cursor: "pointer",
        },
    };

    // Acts on press, and keeps the press from the page and the field's focus
    const onPress = (action: () => void) => (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        action();
    };
    const report = () => {
        sendMessage({ type: "REPORT_DETECTION_PROBLEM", source: problem }).catch(() => {});
        onClose("reported");
    };

    // Remembering already fixed it for this user, so reporting is a favor to
    // others: offered afterwards, and not as the main button
    if (rememberResult === "saved") {
        return (
            <div ref={promptRef} style={styles.prompt} role="status">
                <p style={styles.title}>Field remembered</p>
                <p style={styles.message}>
                    Duckey will use it on this site from now on. Want to help fix it for everyone?
                </p>
                <div style={styles.actions}>
                    <button type="button" style={styles.primary} onMouseDown={onPress(() => onClose("remembered"))}>
                        Done
                    </button>
                    <button type="button" style={styles.secondary} onMouseDown={onPress(report)}>
                        Report it
                    </button>
                </div>
            </div>
        );
    }

    const offerRemember = !!onRemember && rememberResult === null;
    const message = offerRemember
        ? "You entered a code here, but Duckey didn't recognize this as a code field. Remember it for next time?"
        : rememberResult === "failed"
            ? "Duckey couldn't remember this field. You can report it instead."
            : SUGGESTION_TEXT[problem].message;

    return (
        <div ref={promptRef} style={styles.prompt}>
            <p style={styles.title}>{SUGGESTION_TEXT[problem].title}</p>
            <p style={styles.message}>{message}</p>
            <div style={styles.actions}>
                {offerRemember ? (
                    <button
                        type="button"
                        style={styles.primary}
                        onMouseDown={onPress(() => {
                            void onRemember().then((saved) => setRememberResult(saved ? "saved" : "failed"));
                        })}
                    >
                        Remember this field
                    </button>
                ) : (
                    <button type="button" style={styles.primary} onMouseDown={onPress(report)}>
                        Report this field
                    </button>
                )}
                <button type="button" style={styles.secondary} onMouseDown={onPress(() => onClose("not-now"))}>
                    Not now
                </button>
            </div>
            <button type="button" style={styles.link} onMouseDown={onPress(() => onClose("never"))}>
                Don't ask on this site
            </button>
        </div>
    );
};

interface AutofillIconProps {
    matches: AutofillCode[];
    onFill: (code: string, userInitiated?: boolean, remember?: boolean) => void;
    canRemember?: boolean;
    inputElement: HTMLInputElement;
    autoFillSingleMatch: boolean;
    /** False where a lone match must not be filled by itself (not HTTPS, a code sent by SMS) */
    autoFillAllowed?: boolean;
    authState?: AutofillAuthState;
    openOnShow?: boolean;
    autoFillPaused?: boolean;
    /** Show the "Auto-fill paused" report suggestion (already claimed by the caller) */
    suggestPausedReport?: boolean;
    /** "Hide codes" setting */
    hideCodes?: boolean;
}

const AutofillIcon: React.FC<AutofillIconProps> = ({
    matches,
    onFill,
    canRemember = false,
    inputElement,
    autoFillSingleMatch,
    autoFillAllowed = true,
    authState,
    openOnShow = false,
    autoFillPaused = false,
    suggestPausedReport = false,
    hideCodes = false,
}) => {
    // Treat unknown auth state as authenticated so we never block on a missing field.
    const isAuthenticated = !authState || (authState.isLoggedIn && authState.isUnlocked);
    const needsLogin = !!authState && !authState.isLoggedIn;
    // A lone match gets filled without asking (paused after repeated automatic fills)
    const willAutoFill =
        isAuthenticated && autoFillSingleMatch && autoFillAllowed && !autoFillPaused && matches.length === 1;

    // While paused, a lone match keeps the dropdown closed like it would when
    // auto-filling, so a wrongly detected field doesn't keep popping it open
    const shouldAutoOpenDropdown =
        isAuthenticated &&
        !(autoFillSingleMatch && matches.length === 1) &&
        (matches.length > 0 || !autoFillSingleMatch);
    // openOnShow (explicit request, e.g. the context menu) opens even with no
    // matches or a locked vault; a lone match is still filled directly if allowed
    const [isOpen, setIsOpen] = useState(() =>
        openOnShow ? !willAutoFill : shouldAutoOpenDropdown
    );
    const [openedByUser, setOpenedByUser] = useState(false);
    // Auto-fill would have filled a lone match but is paused, and the caller
    // got the go-ahead to suggest a report
    const [showPausedPrompt, setShowPausedPrompt] = useState(suggestPausedReport);
    const closePausedPrompt = useCallback((how: SuggestionClose = "not-now") => {
        // "Report" is recorded by the report message itself
        if (how === "not-now" || how === "never") answerReportSuggestion(how);
        setShowPausedPrompt(false);
    }, []);
    const [theme, setTheme] = useState<ResolvedTheme>("dark");
    const [accentColor, setAccentColor] = useState(ACCENT_COLORS.duckey);
    // Packaged icon for the default accent, otherwise draw it in the user's color
    const iconSrc = useMemo(
        () =>
            accentColor === ACCENT_COLORS.duckey
                ? browser.runtime.getURL("assets/icons/icon32.png")
                : renderDuckeyIconDataUrl(accentColor, 40),
        [accentColor]
    );
    const containerRef = useRef<HTMLDivElement>(null);

    // Load theme on mount
    useEffect(() => {
        getResolvedTheme().then(setTheme);
        getResolvedAccentColor().then(setAccentColor);
    }, []);

    // Auto-fill if single match and setting enabled
    useEffect(() => {
        if (willAutoFill) {
            const { otp } = liveOtp(matches[0]!);
            if (!otp) return;
            // Small delay to let the UI render
            setTimeout(() => {
                onFill(otp, false);
            }, 100);
        }
    }, [matches, onFill, willAutoFill]);

    const handleIconClick = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (showPausedPrompt) closePausedPrompt("not-now");
        setOpenedByUser(true);
        setIsOpen(!isOpen);
    };

    const handleFill = (code: string, remember: boolean) => {
        onFill(code, true, remember);
        setIsOpen(false);
    };

    const iconTitle = isAuthenticated
        ? "Duckey - Click to autofill"
        : needsLogin
            ? "Duckey - Click to log in"
            : "Duckey - Click to unlock";

    const styles: Record<string, React.CSSProperties> = {
        container: {
            position: "relative",
            display: "inline-flex",
            alignItems: "center",
            zIndex: 2147483647,
        },
        iconButton: {
            width: "24px",
            height: "24px",
            borderRadius: "5px",
            backgroundColor: "transparent",
            border: "none",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 0,
            transition: "transform 0.15s, box-shadow 0.15s",
            boxShadow: "0 2px 6px rgba(0, 0, 0, 0.25)",
            overflow: "hidden",
        },
        iconImage: {
            borderRadius: "4px",
            filter: isAuthenticated ? "none" : "grayscale(1)",
            opacity: isAuthenticated ? 1 : 0.5,
            transition: "filter 0.15s, opacity 0.15s",
        },
    };

    return (
        <div ref={containerRef} style={styles.container}>
            <button
                style={styles.iconButton}
                onClick={handleIconClick}
                onMouseEnter={(e) => {
                    (e.currentTarget as HTMLButtonElement).style.transform = "scale(1.05)";
                }}
                onMouseLeave={(e) => {
                    (e.currentTarget as HTMLButtonElement).style.transform = "scale(1)";
                }}
                title={iconTitle}
            >
                {/* 32px+ source rendered at 20px stays sharp on HiDPI displays */}
                <img
                    src={iconSrc}
                    alt="Duckey"
                    width="20"
                    height="20"
                    style={styles.iconImage}
                />
            </button>
            {isOpen && isAuthenticated && (
                <Dropdown
                    matches={matches}
                    onFill={handleFill}
                    onClose={() => setIsOpen(false)}
                    openedByUser={openedByUser}
                    canRemember={canRemember}
                    theme={theme}
                    accentColor={accentColor}
                    hideCodes={hideCodes}
                />
            )}
            {showPausedPrompt && !isOpen && (
                <ReportSuggestionCard
                    problem="auto-fill-loop"
                    onClose={closePausedPrompt}
                    theme={theme}
                    accentColor={accentColor}
                />
            )}
            {isOpen && !isAuthenticated && (
                <AuthPromptDropdown
                    needsLogin={needsLogin}
                    onClose={() => setIsOpen(false)}
                    theme={theme}
                    accentColor={accentColor}
                />
            )}
        </div>
    );
};

// Interface for shadow host with cleanup handler
interface ShadowHostWithCleanup extends HTMLDivElement {
    _cleanup?: () => void;
}

// Global state for popup management
let iconRoot: Root | null = null;
let iconWrapper: HTMLDivElement | null = null;
let shadowHost: ShadowHostWithCleanup | null = null;

/**
 * Position the icon relative to an anchor input.
 * - "inside": overlay on the right edge of the input (default for single inputs).
 * - "outside": place to the right of the input with a small gap (used for
 *   split single-digit inputs that are too narrow for an inset icon).
 */
const positionIcon = (
    anchorElement: HTMLInputElement,
    placement: "inside" | "outside" = "inside"
): void => {
    if (!shadowHost) return;

    const rect = anchorElement.getBoundingClientRect();
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;

    const iconSize = 24;
    const padding = 4;
    const top = rect.top + scrollY + (rect.height - iconSize) / 2;
    const left = placement === "outside"
        ? rect.right + scrollX + padding
        : rect.right + scrollX - iconSize - padding;

    placeMenu(shadowHost, top, left);
};

/**
 * Show the autofill icon next to an input field.
 */
export const showPopup = (
    matches: AutofillCode[],
    onFill: (code: string, userInitiated?: boolean, remember?: boolean) => void,
    inputElement?: HTMLInputElement,
    autoFillSingleMatch = false,
    authState?: AutofillAuthState,
    {
        placement = "inside",
        openOnShow = false,
        autoFillAllowed = true,
        canRemember = false,
        autoFillPaused = false,
        suggestPausedReport = false,
        hideCodes = false,
    }: {
        placement?: "inside" | "outside";
        openOnShow?: boolean;
        autoFillAllowed?: boolean;
        canRemember?: boolean;
        autoFillPaused?: boolean;
        suggestPausedReport?: boolean;
        hideCodes?: boolean;
    } = {}
): void => {
    // Remove existing icon
    hidePopup();

    if (!inputElement) return;

    // Create shadow host
    shadowHost = document.createElement("div");
    shadowHost.id = "ente-auth-icon-host";
    shadowHost.popover = "manual";

    const shadow = shadowHost.attachShadow({ mode: "closed" });

    // Create wrapper inside shadow DOM
    iconWrapper = document.createElement("div");
    // A site's own ::backdrop style would darken the page behind the icon
    const style = document.createElement("style");
    style.textContent = ":host::backdrop { display: none !important; }";
    shadow.append(style, iconWrapper);

    // Mount React component
    iconRoot = createRoot(iconWrapper);
    iconRoot.render(
        <AutofillIcon
            matches={matches}
            onFill={onFill}
            inputElement={inputElement}
            autoFillSingleMatch={autoFillSingleMatch}
            autoFillAllowed={autoFillAllowed}
            canRemember={canRemember}
            authState={authState}
            openOnShow={openOnShow}
            autoFillPaused={autoFillPaused}
            hideCodes={hideCodes}
            suggestPausedReport={suggestPausedReport}
        />
    );

    // Everything outside an open modal dialog ignores clicks
    (inputElement.closest("dialog:modal") ?? document.body).appendChild(shadowHost);

    // Position the icon
    positionIcon(inputElement, placement);
    // Firefox before 125 has no popovers: picking a code goes through the toolbar popup
    shadowHost.showPopover?.();

    // Reposition on scroll/resize
    const handleReposition = () => positionIcon(inputElement, placement);
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("resize", handleReposition);

    // Store cleanup handlers
    shadowHost._cleanup = () => {
        window.removeEventListener("scroll", handleReposition, true);
        window.removeEventListener("resize", handleReposition);
    };
};

/**
 * Hide and cleanup the icon.
 */
export const hidePopup = (): void => {
    if (shadowHost) {
        // Run cleanup handlers
        if (shadowHost._cleanup) {
            shadowHost._cleanup();
        }
    }
    if (iconRoot) {
        iconRoot.unmount();
        iconRoot = null;
    }
    if (shadowHost && shadowHost.parentNode) {
        shadowHost.parentNode.removeChild(shadowHost);
        shadowHost = null;
    }
    iconWrapper = null;
};

/**
 * Check if popup is currently visible.
 */
export const isPopupVisible = (): boolean => {
    return shadowHost !== null;
};

// The standalone report suggestion, shown next to a field Duckey didn't attach to
let suggestionHost: ShadowHostWithCleanup | null = null;
let suggestionRoot: Root | null = null;

const StandaloneSuggestion: React.FC<
    Pick<ReportSuggestionCardProps, "problem" | "onClose" | "onRemember">
> = ({ problem, onClose, onRemember }) => {
    const [theme, setTheme] = useState<ResolvedTheme | null>(null);
    const [accentColor, setAccentColor] = useState(ACCENT_COLORS.duckey);
    useEffect(() => {
        getResolvedAccentColor().then(setAccentColor);
        getResolvedTheme().then(setTheme);
    }, []);
    // Wait for the theme so the card doesn't flash in the wrong colors
    if (!theme) return null;
    return (
        <ReportSuggestionCard
            problem={problem}
            onClose={onClose}
            onRemember={onRemember}
            theme={theme}
            accentColor={accentColor}
            standalone
        />
    );
};

const positionSuggestion = (anchor: HTMLElement): void => {
    if (!suggestionHost) return;
    const rect = anchor.getBoundingClientRect();
    const cardWidth = 280;
    const gutter = 8;
    // Below the field, left-aligned, kept inside the viewport horizontally
    const left = Math.max(gutter, Math.min(rect.left, document.documentElement.clientWidth - cardWidth - gutter));
    suggestionHost.style.top = `${rect.bottom + window.scrollY + 6}px`;
    suggestionHost.style.left = `${left + window.scrollX}px`;
};

/**
 * Show a report suggestion under a field. Marks the suggestion dismissed for
 * this site once the user answers it in any way. With onRemember, it offers to
 * remember the field first, and to report it once saved.
 */
export const showReportSuggestion = (
    anchor: HTMLElement,
    problem: DetectionProblem,
    onRemember?: () => Promise<boolean>
): void => {
    hideReportSuggestion();

    suggestionHost = document.createElement("div");
    suggestionHost.id = "ente-auth-suggestion-host";
    suggestionHost.style.cssText = "all: initial; position: absolute; z-index: 2147483647;";
    const shadow = suggestionHost.attachShadow({ mode: "closed" });
    const wrapper = document.createElement("div");
    shadow.appendChild(wrapper);

    const close = (how: SuggestionClose) => {
        // "Report" is recorded by the report message itself
        if (how === "not-now" || how === "never") answerReportSuggestion(how);
        hideReportSuggestion();
    };
    suggestionRoot = createRoot(wrapper);
    suggestionRoot.render(<StandaloneSuggestion problem={problem} onClose={close} onRemember={onRemember} />);
    document.body.appendChild(suggestionHost);

    positionSuggestion(anchor);
    const reposition = () => positionSuggestion(anchor);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    suggestionHost._cleanup = () => {
        window.removeEventListener("scroll", reposition, true);
        window.removeEventListener("resize", reposition);
    };
};

export const hideReportSuggestion = (): void => {
    suggestionHost?._cleanup?.();
    // Unmount after the current event: closing is triggered from inside the card
    const root = suggestionRoot;
    suggestionRoot = null;
    if (root) setTimeout(() => root.unmount(), 0);
    suggestionHost?.remove();
    suggestionHost = null;
};

// Eye icon (show a hidden code), as in the toolbar popup
const EyeIcon: React.FC = () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
    </svg>
);

// Crossed-out eye icon (hide it again)
const EyeOffIcon: React.FC = () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
);
