"use strict";

const state = {
  pc: null,
  stream: null,
  inputChannel: null,
};

const els = {
  conn: document.getElementById("conn"),
  deviceName: document.getElementById("device-name"),
  deviceId: document.getElementById("device-id"),
  fingerprint: document.getElementById("fingerprint"),
  signalUrl: document.getElementById("signal-url"),
  certPin: document.getElementById("cert-pin"),
  pin: document.getElementById("pin"),
  createInvite: document.getElementById("create-invite"),
  cancelInvite: document.getElementById("cancel-invite"),
  inviteBox: document.getElementById("invite-box"),
  qr: document.getElementById("qr"),
  shortCode: document.getElementById("short-code"),
  peers: document.getElementById("peers"),
  log: document.getElementById("log"),
  pairModal: document.getElementById("pair-modal"),
  pairCopy: document.getElementById("pair-copy"),
  pairFingerprint: document.getElementById("pair-fingerprint"),
  consentModal: document.getElementById("consent-modal"),
  consentCopy: document.getElementById("consent-copy"),
  banner: document.getElementById("banner"),
  bannerText: document.getElementById("banner-text"),
};

function render(snapshot) {
  els.conn.textContent = snapshot.signalingReady ? "Private TLS signaling on" : snapshot.status || "Starting…";
  els.deviceName.textContent = snapshot.identity.name;
  els.deviceId.textContent = snapshot.identity.deviceId;
  els.fingerprint.textContent = snapshot.identity.fingerprint;
  els.signalUrl.textContent = snapshot.signalingUrl || "—";
  els.certPin.textContent = snapshot.certPin || "—";
  els.peers.innerHTML = "";
  if (!snapshot.peers.length) {
    const empty = document.createElement("li");
    empty.textContent = "No paired devices yet.";
    els.peers.appendChild(empty);
  }
  for (const peer of snapshot.peers) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = `${peer.name} · ${peer.online ? "online" : "offline"}`;
    const button = document.createElement("button");
    button.className = "ghost";
    button.textContent = "Unpair";
    button.onclick = () => window.finedesk.unpair(peer.deviceId);
    item.append(label, button);
    els.peers.appendChild(item);
  }
  els.log.innerHTML = "";
  for (const line of snapshot.log) {
    const item = document.createElement("li");
    item.textContent = line;
    els.log.appendChild(item);
  }
  if (snapshot.invite) {
    els.inviteBox.classList.remove("hidden");
    els.cancelInvite.disabled = false;
    els.shortCode.textContent = snapshot.invite.code;
    els.qr.src = snapshot.invite.qrDataUrl;
  } else {
    els.inviteBox.classList.add("hidden");
    els.cancelInvite.disabled = true;
  }
  if (snapshot.pendingPair && snapshot.pendingPair.readyToConfirm) {
    els.pairModal.classList.remove("hidden");
    els.pairCopy.textContent = `${snapshot.pendingPair.name} wants to pair. Confirm only if this fingerprint matches the phone.`;
    els.pairFingerprint.textContent = snapshot.pendingPair.fingerprint;
  } else {
    els.pairModal.classList.add("hidden");
  }
  if (snapshot.pendingSession) {
    els.consentModal.classList.remove("hidden");
    els.consentCopy.textContent = snapshot.pendingSession.control
      ? `${snapshot.pendingSession.name} asks to view and control this PC. Mouse and keyboard work only while this session is allowed. The lock screen, UAC, and password fields stay local.`
      : `${snapshot.pendingSession.name} asks to view this PC screen.`;
  } else {
    els.consentModal.classList.add("hidden");
  }
  if (snapshot.activeSession) {
    els.banner.classList.remove("hidden");
    els.bannerText.textContent = snapshot.activeSession.control
      ? `${snapshot.activeSession.name} is viewing and controlling this PC.`
      : `${snapshot.activeSession.name} is viewing this screen.`;
  } else {
    els.banner.classList.add("hidden");
    stopLocalCapture();
  }
}

async function startHostRtc(offer) {
  stopLocalCapture();
  const source = await window.finedesk.getDesktopSource();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: "desktop",
        chromeMediaSourceId: source.id,
        maxWidth: 1920,
        maxHeight: 1080,
        maxFrameRate: 15,
      },
    },
  });
  const pc = new RTCPeerConnection({ iceServers: [] });
  stream.getTracks().forEach((track) => pc.addTrack(track, stream));
  pc.ondatachannel = (event) => {
    const channel = event.channel;
    if (!channel || channel.label !== "input") {
      return;
    }
    state.inputChannel = channel;
    channel.onmessage = (message) => {
      window.finedesk.injectInput(message.data);
    };
  };
  pc.onicecandidate = (event) => {
    if (event.candidate) {
      window.finedesk.sendIce({
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      });
    }
  };
  await pc.setRemoteDescription({ type: "offer", sdp: offer.sdp });
  if (offer.iceQueue) {
    for (const candidate of offer.iceQueue) {
      await pc.addIceCandidate(candidate);
    }
  }
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await window.finedesk.sendAnswer({ sdp: pc.localDescription.sdp });
  state.pc = pc;
  state.stream = stream;
}

function stopLocalCapture() {
  if (state.inputChannel) {
    try {
      state.inputChannel.close();
    } catch {
      /* ignore */
    }
    state.inputChannel = null;
  }
  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }
  if (state.pc) {
    state.pc.close();
    state.pc = null;
  }
}

els.createInvite.onclick = async () => {
  try {
    await window.finedesk.createInvite(els.pin.value.trim());
  } catch (error) {
    alert(error.message || String(error));
  }
};
els.cancelInvite.onclick = () => window.finedesk.cancelInvite();
document.getElementById("pair-confirm").onclick = () => window.finedesk.confirmPair();
document.getElementById("pair-reject").onclick = () => window.finedesk.rejectPair();
document.getElementById("consent-allow").onclick = () => window.finedesk.allowSession();
document.getElementById("consent-deny").onclick = () => window.finedesk.denySession();
document.getElementById("session-stop").onclick = () => window.finedesk.stopSession();

window.finedesk.onEvent(async (event) => {
  if (event.type === "state") {
    render(event.state);
  }
  if (event.type === "rtc-offer") {
    try {
      await startHostRtc(event.offer);
    } catch (error) {
      await window.finedesk.stopSession();
      alert(`Screen capture failed: ${error.message || error}`);
    }
  }
  if (event.type === "rtc-ice" && state.pc) {
    try {
      await state.pc.addIceCandidate(event.candidate);
    } catch {
      /* ignore late candidates */
    }
  }
  if (event.type === "rtc-stop") {
    stopLocalCapture();
  }
});

window.finedesk.getState().then(render);
