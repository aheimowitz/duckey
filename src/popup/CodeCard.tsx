/**
 * Individual code display card component.
 * Matches the Ente Auth desktop app design.
 */
import React, { useState, useEffect, useRef } from "react";
import { maskCode, prettyFormatCode } from "@shared/code";
import { getProgress, generateOTPs } from "@shared/otp";
import type { Code } from "@shared/types";

/** Longest a hidden code stays visible after a click; it hides sooner if the code changes. */
const REVEAL_MS = 10_000;

interface CodeCardProps {
    code: Code;
    timeOffset: number;
    otp: string;
    nextOtp: string;
    /** Mask the code until it is clicked */
    hidden?: boolean;
    onEdit?: (code: Code) => void;
    onPin?: (code: Code) => void;
}

export const CodeCard: React.FC<CodeCardProps> = ({
    code,
    timeOffset,
    otp,
    nextOtp,
    hidden = false,
    onEdit,
    onPin,
}) => {
    const [copied, setCopied] = useState(false);
    const [revealed, setRevealed] = useState(false);
    const revealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
                setRevealed(false);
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

    useEffect(() => () => clearTimeout(revealTimer.current), []);

    // Show a hidden code until the timer ends or the code changes; clicking again restarts the countdown
    const reveal = () => {
        setRevealed(true);
        clearTimeout(revealTimer.current);
        revealTimer.current = setTimeout(() => setRevealed(false), REVEAL_MS);
    };

    const masked = hidden && !revealed;
    const formatOtp = masked ? maskCode : prettyFormatCode;

    const handleCardClick = async () => {
        if (hidden) reveal();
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
            title={masked ? "Click to copy and show" : undefined}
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
                    <div className="code-otp">{formatOtp(displayOtp)}</div>
                </div>
                <div className="code-right">
                    <div className="code-next-label">next</div>
                    <div className="code-next-otp">{formatOtp(displayNextOtp)}</div>
                </div>
            </div>

            {/* Action buttons (visible on hover) */}
            {(onEdit || onPin) && (
                <div className="code-actions">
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
