"use strict";

const shareUi = {
  filesChannel: null,
  clipboardChannel: null,
  remotePath: "",
  localPath: "",
  files: false,
  clipboard: false,
  nextId: 1,
};

function shareId() {
  const id = `s${shareUi.nextId}`;
  shareUi.nextId += 1;
  return id;
}

function sendChannel(channel, message) {
  if (!channel || channel.readyState !== "open") {
    return;
  }
  channel.send(JSON.stringify(message));
}

async function sendReplies(channel, result) {
  if (!result || !Array.isArray(result.replies)) {
    return result;
  }
  for (const reply of result.replies) {
    sendChannel(channel, reply);
  }
  return result;
}

function setShareStatus(text) {
  const status = document.getElementById("share-status");
  if (status) {
    status.textContent = text;
  }
}

function showSharePanel(session) {
  shareUi.files = Boolean(session && session.files);
  shareUi.clipboard = Boolean(session && session.clipboard);
  document.getElementById("share-panel").classList.remove("hidden");
  document.getElementById("share-title").textContent = session && session.name ? session.name : "Files and clipboard";
  document.getElementById("files-pane").classList.toggle("hidden", !shareUi.files);
  document.getElementById("clipboard-pane").classList.toggle("hidden", !shareUi.clipboard);
}

function hideSharePanel() {
  document.getElementById("share-panel").classList.add("hidden");
  shareUi.filesChannel = null;
  shareUi.clipboardChannel = null;
  shareUi.remotePath = "";
}

function bindChannel(channel) {
  if (!channel) {
    return;
  }
  if (channel.label === "files") {
    shareUi.filesChannel = channel;
    channel.onopen = () => {
      setShareStatus("Files channel open.");
      refreshRemote();
      refreshLocal();
    };
    channel.onmessage = async (event) => {
      const result = await window.finedesk.incomingFiles(event.data);
      await sendReplies(channel, result);
      try {
        const parsed = JSON.parse(event.data);
        if (parsed.kind === "list_ok") {
          renderRemote(parsed);
        }
        if (parsed.kind === "done" || parsed.kind === "error") {
          refreshLocal();
          if (parsed.kind === "error") {
            setShareStatus(`File error: ${parsed.reason}`);
          } else {
            setShareStatus("File transfer finished.");
          }
        }
      } catch {
        /* ignore */
      }
    };
  }
  if (channel.label === "clipboard") {
    shareUi.clipboardChannel = channel;
    channel.onopen = () => setShareStatus("Clipboard channel open. Use Copy or Paste.");
    channel.onmessage = async (event) => {
      const result = await window.finedesk.incomingClipboard(event.data);
      await sendReplies(channel, result);
      const pending = document.getElementById("clip-pending");
      if (result && result.result && result.result.pending) {
        pending.textContent = "Incoming clipboard text is ready. Choose Paste to write it on this PC.";
        setShareStatus("Clipboard text arrived. Paste is required on this PC.");
      }
    };
  }
}

function renderRemote(listing) {
  shareUi.remotePath = listing.path || "";
  document.getElementById("remote-path").textContent = `/${shareUi.remotePath}`;
  const list = document.getElementById("remote-files");
  list.innerHTML = "";
  for (const entry of listing.entries || []) {
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = entry.dir ? `${entry.name}/` : `${entry.name} (${entry.size} bytes)`;
    const actions = document.createElement("div");
    if (entry.dir) {
      const open = document.createElement("button");
      open.className = "ghost";
      open.textContent = "Open";
      open.onclick = () => {
        shareUi.remotePath = shareUi.remotePath ? `${shareUi.remotePath}/${entry.name}` : entry.name;
        refreshRemote();
      };
      actions.appendChild(open);
    } else {
      const download = document.createElement("button");
      download.textContent = "Download";
      download.onclick = () => downloadRemote(entry.name);
      actions.appendChild(download);
    }
    item.append(label, actions);
    list.appendChild(item);
  }
}

async function renderLocal() {
  const listing = await window.finedesk.listLocalFiles(shareUi.localPath);
  const list = document.getElementById("local-files");
  list.innerHTML = "";
  if (!listing || !listing.ok) {
    return;
  }
  for (const entry of listing.entries || []) {
    if (entry.dir) {
      continue;
    }
    const item = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = `${entry.name} (${entry.size} bytes)`;
    const upload = document.createElement("button");
    upload.textContent = "Send";
    upload.onclick = () => uploadLocal(entry.name);
    item.append(label, upload);
    list.appendChild(item);
  }
}

async function refreshRemote() {
  if (!shareUi.files) {
    return;
  }
  const result = await window.finedesk.listRemoteFiles({ id: shareId(), path: shareUi.remotePath });
  await sendReplies(shareUi.filesChannel, result);
}

async function refreshLocal() {
  if (!shareUi.files) {
    return;
  }
  await renderLocal();
}

async function downloadRemote(name) {
  const rel = shareUi.remotePath ? `${shareUi.remotePath}/${name}` : name;
  const result = await window.finedesk.pullFile({ id: shareId(), path: rel });
  await sendReplies(shareUi.filesChannel, result);
  setShareStatus(`Downloading ${name} into the chosen folder.`);
}

async function uploadLocal(name) {
  const rel = shareUi.localPath ? `${shareUi.localPath}/${name}` : name;
  const result = await window.finedesk.pushFile({ id: shareId(), path: rel, dest: shareUi.remotePath });
  if (!result || result.ok === false) {
    setShareStatus(result && result.reason ? result.reason : "Could not send that file.");
    return;
  }
  await sendReplies(shareUi.filesChannel, result);
  setShareStatus(`Sending ${name}.`);
}

async function startShareViewer(session) {
  stopShareViewer();
  showSharePanel(session);
  setShareStatus(`Waiting for ${session.name} to Allow or Deny.`);
  const pc = new RTCPeerConnection(rtcConfig());
  watchIceFailure(pc, (message) => {
    window.finedesk.stopSession();
    setShareStatus(message);
  });
  if (session.files) {
    bindChannel(pc.createDataChannel("files"));
  }
  if (session.clipboard) {
    bindChannel(pc.createDataChannel("clipboard"));
  }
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
  window.fineDeskAppState.viewer = pc;
}

async function startHostDataRtc(offer) {
  stopLocalCapture();
  showSharePanel({
    name: "Paired device",
    files: Boolean(offer.files),
    clipboard: Boolean(offer.clipboard),
  });
  const pc = new RTCPeerConnection(rtcConfig());
  watchIceFailure(pc, (message) => {
    window.finedesk.stopSession();
    setShareStatus(message);
  });
  pc.ondatachannel = (event) => bindChannel(event.channel);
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
  window.fineDeskAppState.pc = pc;
  setShareStatus("Allowed. Waiting for the files or clipboard channel.");
}

function stopShareViewer() {
  hideSharePanel();
}

document.getElementById("choose-folder").onclick = async () => {
  try {
    await window.finedesk.chooseFolder();
  } catch (error) {
    alert(error.message || String(error));
  }
};
document.getElementById("share-stop").onclick = () => window.finedesk.stopSession();
document.getElementById("remote-up").onclick = () => {
  if (!shareUi.remotePath) {
    return;
  }
  const parts = shareUi.remotePath.split("/");
  parts.pop();
  shareUi.remotePath = parts.join("/");
  refreshRemote();
};
document.getElementById("remote-refresh").onclick = () => {
  refreshRemote();
  refreshLocal();
};
document.getElementById("clip-copy").onclick = async () => {
  const clip = await window.finedesk.readClipboard();
  if (!clip.text) {
    setShareStatus("The clipboard is empty.");
    return;
  }
  const result = await window.finedesk.copyClipboard({ id: shareId(), text: clip.text });
  await sendReplies(shareUi.clipboardChannel, result);
  setShareStatus("Copied this PC clipboard to the paired device. The other device still needs Paste.");
};
document.getElementById("clip-paste").onclick = async () => {
  const result = await window.finedesk.pasteClipboard();
  if (!result.ok) {
    setShareStatus(result.reason === "nothing_to_paste" ? "Nothing to paste yet." : "Paste needs an allowed clipboard session.");
    return;
  }
  document.getElementById("clip-pending").textContent = "Pasted the incoming clipboard text on this PC.";
  setShareStatus("Pasted clipboard text.");
};
