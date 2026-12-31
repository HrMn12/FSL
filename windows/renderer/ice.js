"use strict";

window.fineDeskIce = {
  servers: [],
  failMessage: "The session could not connect. Check the network, or enable your FineDesk TURN server.",
};

function rtcConfig() {
  return { iceServers: window.fineDeskIce.servers || [] };
}

function applyIceState(snapshot) {
  if (!snapshot) {
    return;
  }
  window.fineDeskIce.servers = snapshot.iceServers || [];
  if (snapshot.iceFailMessage) {
    window.fineDeskIce.failMessage = snapshot.iceFailMessage;
  }
}

function watchIceFailure(pc, onFail) {
  if (!pc) {
    return;
  }
  pc.oniceconnectionstatechange = () => {
    if (pc.iceConnectionState === "failed") {
      onFail(window.fineDeskIce.failMessage);
    }
  };
}
