// @ts-nocheck
export interface PageLifecycleTargets {
  leaveVoice(): void;
  claimVoice(): void;
  disposeStage(): void;
  resumeStage(): void;
}

export function handlePageHide(persisted: boolean, targets: PageLifecycleTargets): void {
  targets.leaveVoice();
  if (!persisted) targets.disposeStage();
}

export function handlePageShow(persisted: boolean, targets: PageLifecycleTargets): void {
  if (!persisted) return;
  targets.claimVoice();
  targets.resumeStage();
}

export function bindPageLifecycle(target: Pick<Window, "addEventListener">, targets: PageLifecycleTargets): void {
  target.addEventListener("pagehide", (event) => handlePageHide(event.persisted, targets));
  target.addEventListener("pageshow", (event) => handlePageShow(event.persisted, targets));
}
