"use strict";

const state = {
  pc: null,
  stream: null,
  viewer: null,
  input: null,
  control: false,
  pointerDown: false,
  inputChannel: null,
};
window.fineDeskAppState = state;

const els = {
  conn: document.getElementById("conn"),
  deviceName: document.getElementById("device-name"),
  deviceId: document.getElementById("device-id"),
  fingerprint: document.getElementById("fingerprint"),
  signalUrl: document.getElementById("signal-url"),
  certPin: document.getElementById("cert-pin"),
  shareFolder: document.getElementById("share-folder"),
  iceStatus: document.getElementById("ice-status"),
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
  phoneViewer: document.getElementById("phone-viewer"),
  phoneVideo: document.getElementById("phone-video"),
  ringPanel: document.getElementById("ring-panel"),
  ringPanelCopy: document.getElementById("ring-panel-copy"),
  phoneKeys: document.getElementById("phone-keys"),
  viewerTitle: document.getElementById("viewer-title"),
  viewerStatus: document.getElementById("viewer-status"),
};

function render(snapshot) {
  applyIceState(snapshot);
  els.conn.textContent = snapshot.signalingReady ? "Private TLS signaling on" : snapshot.status || "Starting…";
  els.deviceName.textContent = snapshot.identity.name;
  els.deviceId.textContent = snapshot.identity.deviceId;
  els.fingerprint.textContent = snapshot.identity.fingerprint;
  els.signalUrl.textContent = snapshot.signalingUrl || "—";
  els.certPin.textContent = snapshot.certPin || "—";
  els.shareFolder.textContent = snapshot.shareFolder || "—";
  els.iceStatus.textContent = snapshot.iceStatus || "—";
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
    const actions = document.createElement("div");
    actions.className = "peer-actions";
    const view = document.createElement("button");
    view.textContent = "View phone";
    view.disabled = !peer.online;
    view.onclick = () => requestPhone(peer.deviceId, false);
    const control = document.createElement("button");
    control.textContent = "View and control";
    control.disabled = !peer.online;
    control.onclick = () => requestPhone(peer.deviceId, true);
    const files = document.createElement("button");
    files.className = "ghost";
    files.textContent = "Files";
    files.disabled = !peer.online;
    files.onclick = () => requestShare(peer.deviceId, true, false);
    const clip = document.createElement("button");
    clip.className = "ghost";
    clip.textContent = "Clipboard";
    clip.disabled = !peer.online;
    clip.onclick = () => requestShare(peer.deviceId, false, true);
    const ring = document.createElement("button");
    ring.textContent = "Ring phone";
    ring.disabled = !peer.online || (peer.platform && peer.platform !== "android");
    ring.onclick = () => requestRing(peer.deviceId);
    const button = document.createElement("button");
    button.className = "ghost";
    button.textContent = "Unpair";
    button.onclick = () => window.finedesk.unpair(peer.deviceId);
    actions.append(view, control, files, clip, ring, button);
    item.append(label, actions);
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
    els.consentCopy.textContent = consentText(snapshot.pendingSession);
  } else {
    els.consentModal.classList.add("hidden");
  }
  if (snapshot.activeSession) {
    els.banner.classList.remove("hidden");
    els.bannerText.textContent = bannerText(snapshot.activeSession);
  } else {
    els.banner.classList.add("hidden");
    if (!snapshot.activeViewer) {
      stopLocalCapture();
    }
  }
  const dataViewer = (snapshot.activeViewer && !snapshot.activeViewer.view && !snapshot.activeViewer.ring)
    || (snapshot.pendingViewer && !snapshot.pendingViewer.view && !snapshot.pendingViewer.ring);
  if ((snapshot.activeSession && !snapshot.activeSession.view) || dataViewer) {
    const session = snapshot.activeSession || snapshot.activeViewer || snapshot.pendingViewer;
    showSharePanel(session);
    if (snapshot.pendingViewer && !snapshot.pendingViewer.view && !snapshot.pendingViewer.ring) {
      setShareStatus(`Waiting for ${snapshot.pendingViewer.name} to Allow or Deny.`);
    }
  } else if (!snapshot.activeSession && !snapshot.activeViewer && !snapshot.pendingViewer) {
    hideSharePanel();
  }
  if (snapshot.pendingViewer && (snapshot.pendingViewer.view !== false || snapshot.pendingViewer.ring)) {
    els.phoneViewer.classList.remove("hidden");
    els.viewerTitle.textContent = snapshot.pendingViewer.name;
    els.viewerStatus.textContent = snapshot.pendingViewer.ring
      ? `Waiting for ${snapshot.pendingViewer.name} to Allow or Deny the ring.`
      : `Waiting for ${snapshot.pendingViewer.name} to Allow or Deny.`;
    els.phoneVideo.classList.toggle("hidden", Boolean(snapshot.pendingViewer.ring));
    els.ringPanel.classList.toggle("hidden", !snapshot.pendingViewer.ring);
    if (snapshot.pendingViewer.ring) {
      els.ringPanelCopy.textContent = "The phone must Allow before it rings. Deny starts no ring and no hidden session.";
    }
    els.phoneKeys.classList.add("hidden");
    if (!snapshot.pendingViewer.ring) {
      els.phoneKeys.classList.toggle("hidden", !snapshot.pendingViewer.control);
    }
  } else if (snapshot.activeViewer && (snapshot.activeViewer.view !== false || snapshot.activeViewer.ring)) {
    els.phoneViewer.classList.remove("hidden");
    els.viewerTitle.textContent = snapshot.activeViewer.name;
    els.phoneVideo.classList.toggle("hidden", Boolean(snapshot.activeViewer.ring));
    els.ringPanel.classList.toggle("hidden", !snapshot.activeViewer.ring);
    if (snapshot.activeViewer.ring) {
      els.viewerStatus.textContent = `${snapshot.activeViewer.name} is ringing. Stop here to cancel, or Stop on the phone.`;
      els.ringPanelCopy.textContent = `${snapshot.activeViewer.name} allowed the ring. The phone plays a local alarm until Stop or a volume key.`;
      els.phoneKeys.classList.add("hidden");
    } else if (!els.phoneVideo.srcObject) {
      els.viewerStatus.textContent = `${snapshot.activeViewer.name} allowed the session. Waiting for the phone screen.`;
      els.phoneKeys.classList.toggle("hidden", !snapshot.activeViewer.control);
    }
    state.control = Boolean(snapshot.activeViewer.control) && !snapshot.activeViewer.ring;
  } else if (!state.viewer) {
    els.phoneViewer.classList.add("hidden");
    els.phoneVideo.classList.remove("hidden");
    els.ringPanel.classList.add("hidden");
  }
}

function consentText(session) {
  const parts = [];
  if (session.view && session.control) {
    parts.push("view and control this PC. Mouse and keyboard work only while this session is allowed. The lock screen, UAC, and password fields stay local");
  } else if (session.view) {
    parts.push("view this PC screen");
  }
  if (session.files) {
    parts.push("browse and transfer files in the chosen folder");
  }
  if (session.clipboard) {
    parts.push("send clipboard text that this PC pastes only after an explicit Paste");
  }
  return `${session.name} asks to ${parts.join(", ") || "start a session"}. Deny starts no transfer.`;
}

function bannerText(session) {
  if (session.view && session.control) {
    return `${session.name} is viewing and controlling this PC.`;
  }
  if (session.view) {
    return `${session.name} is viewing this screen.`;
  }
  return `${session.name} is using files or clipboard on this PC.`;
}

async function requestPhone(deviceId, control) {
  try {
    await window.finedesk.viewPhone({ deviceId, control });
  } catch (error) {
    alert(error.message || String(error));
  }
}

async function requestShare(deviceId, files, clipboard) {
  try {
    await window.finedesk.shareSession({ deviceId, files, clipboard });
  } catch (error) {
    alert(error.message || String(error));
  }
}

async function requestRing(deviceId) {
  try {
    await window.finedesk.ringPhone({ deviceId });
  } catch (error) {
    alert(error.message || String(error));
  }
}

async function startHostRtc(offer) {
  if (offer && offer.view === false) {
    await startHostDataRtc(offer);
    return;
  }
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
  const pc = new RTCPeerConnection(rtcConfig());
  watchIceFailure(pc, (message) => {
    window.finedesk.stopSession();
    alert(message);
  });
  stream.getTracks().forEach((track) => pc.addTrack(track, stream));
  pc.ondatachannel = (event) => {
    const channel = event.channel;
    if (!channel) {
      return;
    }
    if (channel.label === "files" || channel.label === "clipboard") {
      bindChannel(channel);
      return;
    }
    if (channel.label !== "input") {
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
  hideSharePanel();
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

function stopPhoneViewer() {
  if (state.input) {
    try {
      state.input.close();
    } catch {
      /* ignore */
    }
    state.input = null;
  }
  if (state.viewer) {
    state.viewer.close();
    state.viewer = null;
  }
  els.phoneVideo.srcObject = null;
  state.control = false;
  state.pointerDown = false;
}

async function startPhoneViewer(session) {
  if (session && session.view === false) {
    await startShareViewer(session);
    return;
  }
  stopPhoneViewer();
  const pc = new RTCPeerConnection(rtcConfig());
  watchIceFailure(pc, (message) => {
    window.finedesk.stopSession();
    alert(message);
  });
  pc.addTransceiver("video", { direction: "recvonly" });
  if (session.control) {
    state.input = pc.createDataChannel("input");
  }
  pc.ontrack = (event) => {
    els.phoneVideo.srcObject = event.streams[0] || new MediaStream([event.track]);
    els.viewerStatus.textContent = session.control
      ? `Viewing and controlling ${session.name}.`
      : `Viewing ${session.name}.`;
    els.phoneVideo.focus();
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
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await window.finedesk.sendOffer({ sdp: pc.localDescription.sdp });
  state.viewer = pc;
  state.control = Boolean(session.control);
  els.phoneViewer.classList.remove("hidden");
}

function sendInput(payload) {
  if (!state.control || !state.input || state.input.readyState !== "open") {
    return;
  }
  state.input.send(JSON.stringify(payload));
}

function videoPoint(event) {
  const video = els.phoneVideo;
  const rect = video.getBoundingClientRect();
  const width = video.videoWidth || rect.width;
  const height = video.videoHeight || rect.height;
  const scale = Math.min(rect.width / width, rect.height / height);
  const drawnWidth = width * scale;
  const drawnHeight = height * scale;
  const offsetX = rect.left + (rect.width - drawnWidth) / 2;
  const offsetY = rect.top + (rect.height - drawnHeight) / 2;
  const x = (event.clientX - offsetX) / drawnWidth;
  const y = (event.clientY - offsetY) / drawnHeight;
  if (x < 0 || y < 0 || x > 1 || y > 1) {
    return null;
  }
  return { x, y };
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
document.getElementById("viewer-stop").onclick = () => window.finedesk.stopSession();
els.phoneVideo.tabIndex = 0;
els.phoneVideo.addEventListener("pointerdown", (event) => {
  const point = videoPoint(event);
  if (!point) return;
  state.pointerDown = true;
  els.phoneVideo.setPointerCapture(event.pointerId);
  sendInput({ kind: "pointer", phase: "down", x: point.x, y: point.y });
});
els.phoneVideo.addEventListener("pointermove", (event) => {
  if (!state.pointerDown) return;
  const point = videoPoint(event);
  if (!point) return;
  sendInput({ kind: "pointer", phase: "move", x: point.x, y: point.y });
});
els.phoneVideo.addEventListener("pointerup", (event) => {
  if (!state.pointerDown) return;
  state.pointerDown = false;
  const point = videoPoint(event) || { x: 0, y: 0 };
  sendInput({ kind: "pointer", phase: "up", x: Math.min(1, Math.max(0, point.x)), y: Math.min(1, Math.max(0, point.y)) });
});
els.phoneVideo.addEventListener("keydown", (event) => {
  if (!state.control) return;
  if (event.key === "Backspace" || event.key === "Enter" || event.key === "Tab") {
    event.preventDefault();
    sendInput({ kind: "key", key: event.key });
    return;
  }
  if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    sendInput({ kind: "text", text: event.key });
  }
});
document.querySelectorAll("[data-nav]").forEach((button) => {
  button.onclick = () => sendInput({ kind: "nav", key: button.getAttribute("data-nav") });
});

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
  if (event.type === "viewer-start") {
    try {
      await startPhoneViewer(event.session);
    } catch (error) {
      await window.finedesk.stopSession();
      alert(`Could not start the phone viewer: ${error.message || error}`);
    }
  }
  if (event.type === "rtc-ice" && state.viewer && document.getElementById("share-panel") && !document.getElementById("share-panel").classList.contains("hidden")) {
    try {
      await state.viewer.addIceCandidate(event.candidate);
    } catch {
      /* ignore late candidates */
    }
  }
  if (event.type === "rtc-answer" && state.viewer) {
    try {
      await state.viewer.setRemoteDescription({ type: "answer", sdp: event.answer.sdp });
      if (event.answer.iceQueue) {
        for (const candidate of event.answer.iceQueue) {
          await state.viewer.addIceCandidate(candidate);
        }
      }
    } catch (error) {
      await window.finedesk.stopSession();
      alert(`Phone answer failed: ${error.message || error}`);
    }
  }
  if (event.type === "rtc-ice" && state.viewer) {
    try {
      await state.viewer.addIceCandidate(event.candidate);
    } catch {
      /* ignore late candidates */
    }
  }
  if (event.type === "viewer-stop") {
    stopPhoneViewer();
    stopShareViewer();
    els.phoneViewer.classList.add("hidden");
  }
  if (event.type === "share-host") {
    showSharePanel(event.session);
    setShareStatus("Allowed. Waiting for the files or clipboard channel.");
  }
});

window.finedesk.getState().then(render);
