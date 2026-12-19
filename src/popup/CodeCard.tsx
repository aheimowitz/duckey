/**
 * Individual code display card component.
 * Matches the Ente Auth desktop app design.
 */
import React, { useState, useEffect, useRef } from "react";
import { prettyFormatCode } from "@shared/code";
import { getProgress, generateOTPs } from "@shared/otp";
import type { Code } from "@shared/types";

/** How long a hidden code stays visible once shown. */
const REVEAL_MS = 10_000;

interface CodeCardProps {
    code: Code;
    timeOffset: number;
    otp: string;
    nextOtp: string;
    /** Mask the code until it is shown with the eye button */
    hidden?: boolean;
    onEdit?: (code: Code) => void;
    onPin?: (code: Code) => void;
    /** Link the current site to this code (shown only for codes that don't match it yet) */
    onLinkSite?: (code: Code) => void;
    /** Clicking the card picks it (for a page waiting for a code) instead of copying */
    onSelect?: (code: Code) => void;
    linkSiteLabel?: string;
}

export const CodeCard: React.FC<CodeCardProps> = ({
    code,
    timeOffset,
    otp,
    nextOtp,
    hidden = false,
    onEdit,
    onPin,
    onLinkSite,
    onSelect,
    linkSiteLabel = "Use for this site",
}) => {
    const [copied, setCopied] = useState(false);
    const [revealed, setRevealed] = useState(false);
    const progressBarRef = useRef<HTMLDivElement>(null);

    // Local OTP state that updates at period boundaries (synced with progress bar)
    const [displayOtp, setDisplayOtp] = useState(otp);
    const [displayNextOtp, setDisplayNextOtp] = useState(nextOtp);

    // Animate progress bar via requestAnimationFrame — immune to DOM reordering
    const period = code.period;
    const [isWarning, setIsWarning] = useState(() => getProgress(code, timeOffset) < 0.4);

    useEffect(() => {
        const progressBar = progressBarRef.current;
        if (!progressBar) return;

        progressBar.style.transition = 'none';

        let rafId: number;
        let lastPeriodStart = 0;
        let wasWarning = false;

        const animate = () => {
            const periodMs = period * 1000;
            const timestamp = Date.now() + timeOffset;
            const timeRemaining = periodMs - (timestamp % periodMs);
            const currentProgress = timeRemaining / periodMs;

            progressBar.style.width = `${currentProgress * 100}%`;

            // Update OTPs at period boundary
            const currentPeriodStart = Math.floor(timestamp / periodMs);
            if (currentPeriodStart !== lastPeriodStart) {
                lastPeriodStart = currentPeriodStart;
                const [newOtp, newNextOtp] = generateOTPs(code, timeOffset);
                setDisplayOtp(newOtp);
                setDisplayNextOtp(newNextOtp);
            }

            // Only trigger re-render when warning state actually changes
            const isNowWarning = currentProgress < 0.4;
            if (isNowWarning !== wasWarning) {
                wasWarning = isNowWarning;
                setIsWarning(isNowWarning);
            }

            rafId = requestAnimationFrame(animate);
        };

        // Initialize
        const periodMs = period * 1000;
        const timestamp = Date.now() + timeOffset;
        lastPeriodStart = Math.floor(timestamp / periodMs);
        wasWarning = (periodMs - (timestamp % periodMs)) / periodMs < 0.4;
        setIsWarning(wasWarning);

        rafId = requestAnimationFrame(animate);

        return () => cancelAnimationFrame(rafId);
    }, [period, timeOffset, code]);

    // Sync with parent props when they change (e.g., initial load or code change)
    useEffect(() => {
        setDisplayOtp(otp);
        setDisplayNextOtp(nextOtp);
    }, [otp, nextOtp]);

    // Hide a shown code again after a while
    useEffect(() => {
        if (!revealed) return;
        const timer = setTimeout(() => setRevealed(false), REVEAL_MS);
        return () => clearTimeout(timer);
    }, [revealed]);

    const masked = hidden && !revealed;
    const renderOtp = (value: string) =>
        hidden ? <HideableCode value={value} masked={masked} /> : prettyFormatCode(value);

    const handleCardClick = async () => {
        if (onSelect) {
            onSelect(code);
            return;
        }
        try {
            await navigator.clipboard.writeText(displayOtp);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch (error) {
            console.error("Failed to copy:", error);
        }
    };

    return (
        <div
            className={`code-card ${copied ? "copied" : ""}`}
            onClick={handleCardClick}
        >
            {/* Progress bar at top */}
            <div
                ref={progressBarRef}
                className={`code-progress-bar ${isWarning ? "warning" : ""}`}
            />

            {/* Pin indicator - subtle corner triangle */}
            {code.codeDisplay?.pinned && (
                <div className="pin-indicator">
                    <svg viewBox="0 0 24 24" fill="currentColor">
                        <path d="M16,12V4H17V2H7V4H8V12L6,14V16H11.2V22H12.8V16H18V14L16,12Z" />
                    </svg>
                </div>
            )}

            {/* Card content */}
            <div className="code-content">
                <div className="code-left">
                    <div className="code-issuer">{code.issuer}</div>
                    <div className="code-account">{code.account || ""}</div>
                    <div className="code-otp">{renderOtp(displayOtp)}</div>
                </div>
                <div className="code-right">
                    <div className="code-next-label">next</div>
                    <div className="code-next-otp">{renderOtp(displayNextOtp)}</div>
                </div>
            </div>

            {/* Action buttons (visible on hover) */}
            {(hidden || onEdit || onPin || onLinkSite) && (
                <div className="code-actions">
                    {hidden && (
                        <button
                            className="code-action-button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setRevealed((prev) => !prev);
                            }}
                            title={masked ? "Show code" : "Hide code"}
                        >
                            {masked ? <EyeIcon /> : <EyeOffIcon />}
                        </button>
                    )}
                    {onLinkSite && (
                        <button
                            className="code-action-button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onLinkSite(code);
                            }}
                            title={linkSiteLabel}
                            aria-label={linkSiteLabel}
                        >
                            <LinkIcon />
                        </button>
                    )}
                    {onPin && (
                        <button
                            className={`code-action-button ${code.codeDisplay?.pinned ? "active" : ""}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                onPin(code);
                            }}
                            title={code.codeDisplay?.pinned ? "Unpin" : "Pin"}
                        >
                            <PinIcon />
                        </button>
                    )}
                    {onEdit && (
                        <button
                            className="code-action-button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onEdit(code);
                            }}
                            title="Edit"
                        >
                            <EditIcon />
                        </button>
                    )}
                </div>
            )}

            {/* Copied toast pill */}
            {copied && <div className="copied-pill">Copied</div>}
        </div>
    );
};

// A code that can switch between digits and dots. Both sit in slots of the same
// width (some fonts draw a narrower 7), so switching doesn't shift anything.
// Steam codes have letters, which can be wider than a slot, so they aren't slotted.
const HideableCode: React.FC<{ value: string; masked: boolean }> = ({ value, masked }) => {
    if (masked) {
        return (
            <span role="img" aria-label="Hidden code">
                {Array.from(prettyFormatCode("0".repeat(value.length)), (char, i) =>
                    char === " " ? " " : <span key={i} className="code-slot code-dot" />
                )}
            </span>
        );
    }
    return (
        <span key="shown" className="code-revealed">
            {Array.from(prettyFormatCode(value), (char, i) =>
                char !== " " && /^\d+$/.test(value) ? (
                    <span key={i} className="code-slot">{char}</span>
                ) : (
                    char
                )
            )}
        </span>
    );
};

// Eye icon (show a hidden code)
const EyeIcon: React.FC = () => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
    >
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
        <circle cx="12" cy="12" r="3" />
    </svg>
);

// Crossed-out eye icon (hide it again)
const EyeOffIcon: React.FC = () => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
    >
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
        <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
);

// Link icon
const LinkIcon: React.FC = () => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
    >
        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
);

// Pin icon
const PinIcon: React.FC = () => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="currentColor"
    >
        <path d="M16,12V4H17V2H7V4H8V12L6,14V16H11.2V22H12.8V16H18V14L16,12Z" />
    </svg>
);

// Edit icon (pencil)
const EditIcon: React.FC = () => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
    >
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
);
