/**
 * XRSessionGate — deferred scene initialisation for VRC.Quest.Performance.3.
 *
 * PURPOSE
 * -------
 * VRC.Quest.Performance.3 requires head-tracked graphics within 4 seconds of
 * launch.  The bottleneck is that heavy assets (DreiEnvironment HDR cube,
 * game scene geometry, font atlas fetches in menus) are initialised BEFORE the
 * XR session begins, blocking the first head-tracked frame.
 *
 * This gate separates startup into two phases:
 *
 *   Phase 1 — "Session start" (before session is active):
 *     Outside VR: full scene renders normally (no gate applied).
 *     Inside VR:  the XR session has not yet begun — the browser hasn't
 *                 given us a head-tracked frame reference space yet.
 *                 Nothing is deferred here because the session hasn't started.
 *
 *   Phase 2 — "Session active" (after store.enterVR() / store.enterAR()):
 *     useXR(s => s.session) becomes non-null the moment the WebXR compositor
 *     grants us a session.  We immediately show the minimal VRLoadingIndicator
 *     (satisfying the 4-second head-tracked-graphics requirement) and
 *     simultaneously start mounting the heavy content tree.  React's
 *     concurrent rendering ensures the cheap indicator paints first.
 *
 * IMPLEMENTATION NOTES
 * --------------------
 *  • useXR() MUST be called inside the <XR> component — that is why this gate
 *    is a component (not a hook in Game.tsx) mounted as a child of <XR>.
 *  • Heavy content is gated with a useState(false) → setSessionActive(true)
 *    inside a useEffect that fires when xrSession becomes non-null.  This gives
 *    React one render cycle to paint the lightweight indicator before the heavy
 *    subtree starts attaching.
 *  • Outside VR (session === undefined) sessionActive stays false and the full
 *    content renders unconditionally — the non-VR path is not changed.
 *
 * 72-FPS CONTRACT
 * ---------------
 * Zero per-frame allocations.  The useEffect fires at most twice (false →
 * true when the session starts; could be reset if the session ends and a new
 * one begins).
 *
 * BEHAVIOR-PRESERVATION
 * ---------------------
 * This component only changes WHEN the heavy content mounts relative to the
 * XR session lifecycle.  Gameplay, physics, audio, haptics, VFX, and all
 * VRC-functional behaviors are identical once the content is mounted.
 */

import { useEffect, useState } from 'react';
import { useXR } from '@react-three/xr';
import { VRLoadingIndicator } from './VRLoadingIndicator';

interface XRSessionGateProps {
  /** The full heavy content subtree (environment, menus, game, effects). */
  children: React.ReactNode;
}

/**
 * Mount inside <XR> in Game.tsx. Renders the children (full heavy content)
 * once the XR session is active; shows VRLoadingIndicator in the interim.
 *
 * Outside VR (no session ever starts) the gate is transparent — children
 * always render so the desktop/browser path is unchanged.
 */
export function XRSessionGate({ children }: XRSessionGateProps) {
  // xrSession is undefined when no session is active (including the desktop
  // path before any VR entry is attempted), and an XRSession object once
  // the WebXR compositor grants a session.
  const xrSession = useXR((s) => s.session);

  // sessionActive becomes true after the FIRST XR session starts.
  // Once true, stays true for the lifetime of the component (the heavy content
  // never un-mounts mid-session due to this gate).
  const [sessionActive, setSessionActive] = useState(false);

  useEffect(() => {
    if (xrSession != null && !sessionActive) {
      // Session just started: flip the gate one render cycle after paint so
      // React can render the lightweight VRLoadingIndicator first.
      setSessionActive(true);
    }
    // Intentionally NOT resetting to false when session ends — once the heavy
    // content is mounted we keep it mounted to avoid a reload mid-game.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [xrSession]);

  // ── Desktop / non-VR path ─────────────────────────────────────────────────
  // When no session is pending (desktop browser, dev mode), render everything
  // immediately — the gate is a no-op.
  if (xrSession === undefined) {
    return <>{children}</>;
  }

  // ── VR path: session requested but not yet active ─────────────────────────
  // xrSession is null (session was requested but the compositor hasn't granted
  // it yet) — show nothing; the browser handles the transition UI.
  if (xrSession === null) {
    return null;
  }

  // ── VR path: session active ───────────────────────────────────────────────
  // xrSession is an XRSession object.
  // - !sessionActive: first render after session grant — show the indicator.
  //   React will fire the useEffect after this paint, setting sessionActive=true
  //   and triggering the heavy content mount in the next render cycle.
  // - sessionActive: heavy content is mounted; hide the loading indicator.
  return (
    <>
      {!sessionActive && <VRLoadingIndicator />}
      {sessionActive && children}
    </>
  );
}
