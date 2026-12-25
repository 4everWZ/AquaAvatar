// Window drawing and the native movement grant have independent lifetimes.
// Choosing an activity can supersede a life poll, but does not invalidate an
// acknowledged desktop_control request or hide a live character.
export function createDesktopWindowLifecycle(permission, presentation) {
  let permitSerial=0, viewSerial=0;

  async function permit(allowed) {
    const serial=++permitSerial;
    const request=permission.prepare(allowed);
    const value=await permission.send(request.body);
    if(serial!==permitSerial || !request.owns())return false;
    if(!Number.isSafeInteger(value)||value<=0)throw Error('桌面许可回执无效。');
    request.accept(value);
    return request.current(); // Only the original action may run its continuation.
  }

  async function visibility(keepDragReturn=false) {
    const serial=++viewSerial;
    presentation.suspend(keepDragReturn===true);
    try {
      await presentation.interrupt();
      if(serial!==viewSerial)return;
      if(!presentation.active()){presentation.clearHidden();return;}
      const owns=presentation.owner();
      const refresh=await permit(presentation.allowMovement());
      if(serial!==viewSerial || !presentation.active() || !owns())return;
      presentation.resume(); // A more recent menu action still needs its normal body clock.
      if(refresh)await presentation.poll();
    } finally {
      presentation.done();
    }
  }
  return {permit,visibility};
}
