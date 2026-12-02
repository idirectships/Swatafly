/**
 * SettingsController — top-level orchestrator for M3 comfort/settings features.
 *
 * Responsibilities
 * ----------------
 * 1. Mount the turn control hook (snap/smooth + height offset).
 * 2. Mount the comfort vignette R3F driver (reads axes in useFrame).
 * 3. Control the open/close state of the 3D in-VR settings panel.
 * 4. Expose open callback to Game3DMenu via window.__openSettings.
 *
 * Must mount INSIDE the Canvas/XR context (uses useFrame via sub-hooks).
 *
 * DOM overlays (ComfortVignette div, SettingsPanel2D) are mounted OUTSIDE
 * the Canvas in Game.tsx.
 */

import { useState } from 'react';
import { useTurnControl } from './useTurnControl';
import { ComfortVignetteDriver } from './ComfortVignette';
import { SettingsPanel3D } from './SettingsPanel3D';

export function SettingsController() {
  const [open, setOpen] = useState(false);

  // Mount turn control (snap/smooth + height offset) — no render output
  useTurnControl();

  const handleOpen = () => setOpen(true);
  const handleClose = () => setOpen(false);

  // Expose open trigger to Game3DMenu (sibling in the same Canvas, no shared context)
  if (typeof window !== 'undefined') {
    (window as Window & { __openSettings?: () => void }).__openSettings = handleOpen;
  }

  return (
    <>
      {/* Vignette driver: reads gamepad axes in useFrame, drives DOM div imperatively */}
      <ComfortVignetteDriver />
      {/* 3D settings panel (only when open) */}
      {open && <SettingsPanel3D onClose={handleClose} />}
    </>
  );
}
