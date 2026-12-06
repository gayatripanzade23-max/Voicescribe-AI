
"use strict";

// ==========================================
// VOICESCRIBE AI - ALL 12 SCREENS
// BACKGROUND RECORDING INTEGRATION
// ==========================================

const $ = id => document.getElementById(id);
const all = s => [...document.querySelectorAll(s)];

const onboarding = new Set([
    "splash", "welcome", "login", "setup"
]);

const system = matchMedia("(prefers-color-scheme: dark)");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");

const storageKey = "voicescribeWorkspaceV1";
const stateKey = "voicescribeRecordingState";

let data = {
    theme: "dark",
    animations: true,
    name: "",
    meetings: [],
    tasks: []
};

let page = "splash";
let selected = null;
let busy = false;
let commandBusy = false;
let saveQueue = Promise.resolve();
let stateQueue = Promise.resolve();

let recordingState = {
    status: "idle",
    meetingId: null,
    title: "",
    elapsed: 0,
    startedAt: null,
    micEnabled: true,
    result: null,
    error: null
};

const activeStatuses = new Set([
    "starting",
    "recording",
    "paused",
    "stopping",
    "processing"
]);

function isExtension() {
    return Boolean(globalThis.chrome?.runtime?.id);
}

function isActive() {
    return activeStatuses.has(recordingState.status);
}

// ==========================================
// LOCAL STORAGE
// ==========================================

function save() {

    const snapshot = JSON.parse(JSON.stringify(data));

    saveQueue = saveQueue.catch(() => {}).then(async () => {

        if (globalThis.chrome?.storage?.local) {

            await chrome.storage.local.set({
                [storageKey]: snapshot
            });

        } else {

            localStorage.setItem(
                storageKey,
                JSON.stringify(snapshot)
            );
        }

    }).catch(() => {

        $("notice").textContent =
            "Could not save workspace locally.";
    });

    return saveQueue;
}

async function load() {

    try {

        const saved = globalThis.chrome?.storage?.local

            ? (await chrome.storage.local.get(
                storageKey
            ))[storageKey]

            : JSON.parse(
                localStorage.getItem(storageKey) || "null"
            );

        if (saved) data = { ...data, ...saved };

    } catch {

        $("notice").textContent =
            "Could not load saved workspace.";
    }

    if (!["dark", "light", "system"].includes(data.theme)) {

        data.theme = "dark";
    }
}

// ==========================================
// THEME MANAGEMENT
// ==========================================

function theme() {

    document.body.dataset.theme = onboarding.has(page)

        ? "dark"

        : data.theme === "system"

            ? system.matches ? "dark" : "light"

            : data.theme;

    all("[data-theme-choice]").forEach(b => {

        b.setAttribute(
            "aria-pressed",
            String(b.dataset.themeChoice === data.theme)
        );
    });

    $("animations").checked = data.animations;

    drawOnce();
}

// ==========================================
// SCREEN NAVIGATION
// ==========================================

function go(next, force = false) {

    if (!$(next)) return;

    if (
        !force &&
        (busy || isActive()) &&
        next !== "live" &&
        next !== "processing"
    ) {

        $("notice").textContent =
            "Stop the recording before leaving this screen.";

        return;
    }

    page = next;

    all(".screen").forEach(s => {

        s.hidden = s.id !== next;
    });

    document.body.dataset.page = next;

    document.body.dataset.onboarding =
        String(onboarding.has(next));

    $("header").hidden =
        $("nav").hidden =
            onboarding.has(next);

    all("#nav button").forEach(b => {

        if (b.dataset.go === next) {

            b.setAttribute("aria-current", "page");

        } else {

            b.removeAttribute("aria-current");
        }
    });

    $("notice").textContent = "";

    theme();
    refresh();

    window.scrollTo(0, 0);
}

all("[data-go]").forEach(b => {

    b.onclick = () => go(b.dataset.go);
});

// ==========================================
// THEME OPTIONS
// ==========================================

all(".themes").forEach(el => {

    for (const value of ["light", "dark", "system"]) {

        const b = document.createElement("button");

        b.textContent = {
            light: "☀ Light",
            dark: "☾ Dark",
            system: "System"
        }[value];

        b.dataset.themeChoice = value;

        b.onclick = () => {

            data.theme = value;

            theme();
            save();
        };

        el.append(b);
    }
});

system.addEventListener("change", theme);
reduced.addEventListener("change", drawOnce);

// ==========================================
// AUTHENTICATION
// ==========================================

$("auth").onsubmit = e => {

    e.preventDefault();

    $("auth-status").textContent =
        "Authentication is not connected. Continue to the local workspace instead.";

    e.target.querySelector(
        "input[type=password]"
    ).value = "";
};

$("signup").onclick = () => {

    $("auth-title").textContent =
        "Create an account.";

    $("auth-status").textContent =
        "Registration requires an authentication backend.";
};

$("reset").onclick = () => {

    $("auth-status").textContent =
        "Password reset requires an authentication backend.";
};

// ==========================================
// MICROPHONE PERMISSION
// ==========================================

$("mic-test").onclick = async () => {

    try {

        const stream =
            await navigator.mediaDevices.getUserMedia({
                audio: true
            });

        stream.getTracks().forEach(t => t.stop());

        $("mic-status").textContent =
            "Microphone access verified.";

    } catch (error) {

        $("mic-status").textContent =
            "Microphone unavailable: " + error.message;
    }
};

$("setup-next").onclick = () => {

    if (!$("consent").checked) {

        $("mic-status").textContent =
            "Please acknowledge recording consent first.";

        return;
    }

    go("dashboard");
};

// ==========================================
// GENERAL HELPERS
// ==========================================

function uid() {
    return crypto.randomUUID();
}

function current() {

    return data.meetings.find(
        m => m.id === selected
    );
}

function node(tag, text, cls) {

    const n = document.createElement(tag);

    if (text !== undefined) n.textContent = text;

    if (cls) n.className = cls;

    return n;
}

function button(text, fn) {

    const b = node("button", text);

    b.onclick = fn;

    return b;
}

function hasNotes(m) {

    return [
        "summary",
        "decisions",
        "actions",
        "transcript"
    ].some(k => m[k]?.trim());
}

// ==========================================
// MEETING LIST
// ==========================================

function meetingList(el, items) {

    el.replaceChildren();

    if (!items.length) {

        el.append(node("p", "No meetings yet."));
    }

    for (const m of items) {

        const b = button(

            m.title + " · " +
            new Date(m.date).toLocaleDateString(),

            () => {

                selected = m.id;

                go("details");
            }
        );

        b.className = "meeting-row";

        el.append(b);
    }
}

// ==========================================
// REFRESH FRONTEND
// ==========================================

function refresh() {

    const hour = new Date().getHours();

    $("greeting").textContent =

        (
            hour < 12

                ? "Good morning"

                : hour < 17

                    ? "Good afternoon"

                    : "Good evening"

        ) + (data.name ? ", " + data.name : ".");

    $("meeting-count").textContent =
        data.meetings.length;

    $("task-count").textContent =
        data.tasks.filter(t => !t.done).length;

    meetingList(
        $("recent"),
        data.meetings.slice(0, 3)
    );

    const q = $("search").value.toLowerCase();
    const f = $("history-filter").value;

    meetingList(

        $("history-list"),

        data.meetings.filter(m =>

            m.title.toLowerCase().includes(q) &&

            (
                f === "all" ||
                (f === "notes") === hasNotes(m)
            )
        )
    );

    renderTasks();

    if (page === "settings") {

        $("profile-name").value = data.name;
    }

    const m = current();

    if (page === "insights" && m) {

        $("insight-title").textContent = m.title;

        for (const k of [
            "summary",
            "decisions",
            "actions",
            "transcript"
        ]) {

            $(k).value = m[k] || "";
        }
    }

    if (page === "details" && m) {

        $("detail-title").textContent = m.title;

        $("detail-content").replaceChildren();

        for (const k of [
            "summary",
            "decisions",
            "actions",
            "transcript"
        ]) {

            const a = node("article");

            a.append(

                node(
                    "h2",
                    k === "actions"
                        ? "Action items"
                        : k[0].toUpperCase() + k.slice(1)
                ),

                node(
                    "p",
                    m[k] || "No notes yet.",
                    "note"
                )
            );

            $("detail-content").append(a);
        }
    }
}

$("search").oninput = refresh;
$("history-filter").onchange = refresh;

// ==========================================
// TASK MANAGEMENT
// ==========================================

$("task-form").onsubmit = e => {

    e.preventDefault();

    const title = $("task-title").value.trim();

    if (!title) return;

    data.tasks.unshift({

        id: uid(),

        title,

        assignee: $("assignee").value.trim(),

        deadline: $("deadline").value,

        priority: $("priority").value,

        done: false
    });

    e.target.reset();

    save();
    refresh();
};

function renderTasks() {

    const el = $("task-list");
    const f = $("task-filter").value;

    el.replaceChildren();

    for (const t of data.tasks.filter(

        t => f === "all" ||
            (f === "done") === t.done

    )) {

        const a = node("article");
        const l = node("label", undefined, "check");
        const c = node("input");

        c.type = "checkbox";
        c.checked = t.done;

        c.onchange = () => {

            t.done = c.checked;

            save();
            refresh();
        };

        l.append(
            c,
            node("span", t.title)
        );

        a.append(

            l,

            node(

                "p",

                [
                    t.assignee,

                    t.deadline
                        ? "Due " + t.deadline
                        : "No deadline",

                    t.priority

                ].filter(Boolean).join(" · ")
            ),

            button("Delete task", () => {

                data.tasks = data.tasks.filter(
                    x => x.id !== t.id
                );

                save();
                refresh();
            })
        );

        el.append(a);
    }

    if (!el.children.length) {

        el.append(
            node("p", "No tasks in this view.")
        );
    }
}

$("task-filter").onchange = renderTasks;

// ==========================================
// SETTINGS
// ==========================================

$("save-profile").onclick = () => {

    data.name = $("profile-name").value.trim();

    save();

    $("settings-status").textContent =
        "Local display name saved.";
};

$("animations").onchange = () => {

    data.animations = $("animations").checked;

    save();
    drawOnce();
};

$("logout").onclick = () => go("welcome");

// ==========================================
// MEETING NOTES
// ==========================================

$("notes-form").onsubmit = e => {

    e.preventDefault();

    const m = current();

    if (!m) return;

    for (const k of [
        "summary",
        "decisions",
        "actions",
        "transcript"
    ]) {

        m[k] = $(k).value;
    }

    save();

    go("details");
};

$("edit-notes").onclick = () => go("insights");

$("open-insights").onclick = () => go("insights");

function notesText() {

    const m = current();

    return m

        ? [

            m.title,

            ...[
                "summary",
                "decisions",
                "actions",
                "transcript"
            ].map(

                k => k.toUpperCase() +
                    "\n" + (m[k] || "")
            )

        ].join("\n\n")

        : "";
}

// ==========================================
// DOWNLOAD AND COPY NOTES
// ==========================================

function download(blob, name) {

    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");

    a.href = url;
    a.download = name;

    a.click();

    setTimeout(
        () => URL.revokeObjectURL(url),
        30000
    );
}

$("copy-notes").onclick = async () => {

    try {

        await navigator.clipboard.writeText(
            notesText()
        );

        $("detail-status").textContent =
            "Notes copied.";

    } catch {

        $("detail-status").textContent =
            "Clipboard unavailable. Download notes instead.";
    }
};

$("download-notes").onclick = () => {

    download(

        new Blob(
            [notesText()],
            { type: "text/plain" }
        ),

        "meeting-notes.txt"
    );
};

$("delete-meeting").onclick = () => {

    if (!confirm(
        "Delete this meeting and its notes?"
    )) return;

    data.meetings = data.meetings.filter(
        m => m.id !== selected
    );

    selected = null;

    save();

    go("history");
};

// ==========================================
// BACKGROUND COMMUNICATION
// ==========================================

async function sendCommand(action, payload = {}) {

    if (!isExtension()) {

        throw new Error(
            "Open VoiceScribe using the Chrome extension."
        );
    }

    const response =
        await chrome.runtime.sendMessage({

            target: "background",

            action,

            ...payload
        });

    if (!response) {

        throw new Error(
            "Background recorder did not respond."
        );
    }

    if (response.success === false) {

        throw new Error(
            response.error ||
            "Recording command failed."
        );
    }

    return response;
}

// ==========================================
// RECORDING TIMER
// ==========================================

function clock() {

    let elapsed = Number(
        recordingState.elapsed || 0
    );

    if (

        recordingState.status === "recording" &&

        recordingState.startedAt

    ) {

        elapsed +=

            Date.now() -
            recordingState.startedAt;
    }

    const sec = Math.floor(
        Math.max(0, elapsed) / 1000
    );

    $("timer").textContent = [

        Math.floor(sec / 3600),

        Math.floor(sec / 60) % 60,

        sec % 60

    ].map(

        n => String(n).padStart(2, "0")

    ).join(":");
}

// ==========================================
// RECORDING CONTROLS
// ==========================================

function updateRecordingControls() {

    const status = recordingState.status;

    const active = [

        "recording",
        "paused"

    ].includes(status);

    $("record-start").disabled =
        commandBusy || isActive();

    $("record-pause").disabled =
        commandBusy || !active;

    $("record-stop").disabled =
        commandBusy || !active;

    $("mic-toggle").disabled =
        commandBusy || !active;

    $("record-pause").textContent =

        status === "paused"
            ? "Resume"
            : "Pause";

    $("mic-toggle").textContent =

        recordingState.micEnabled === false

            ? "Unmute recorded microphone"

            : "Mute recorded microphone";

    $("record-dot").classList.toggle(

        "recording",

        status === "recording"
    );

    const labels = {

        idle:
            "Ready. Open Google Meet and click the VoiceScribe extension icon.",

        starting:
            "Connecting to Google Meet and microphone...",

        recording:
            "Recording in progress",

        paused:
            "Recording paused",

        stopping:
            "Finalizing recording...",

        processing:
            "Generating meeting insights...",

        completed:
            "Meeting processed successfully.",

        error:
            recordingState.error ||
            "Recording failed."
    };

    $("record-status").textContent =
        labels[status] || labels.idle;

    clock();
}

// ==========================================
// SAVE BACKGROUND MEETING RESULTS
// ==========================================

async function storeMeetingResult(state) {

    if (!state.meetingId) return;

    // Serialize result imports between extension
    // views where the Web Locks API is available.

    const persist = async () => {

        await saveQueue;

        await load();

        let m = data.meetings.find(

            item => item.id === state.meetingId
        );

        // Do not overwrite completed meeting notes
        // when the same result arrives again.

        if (m?.analysisImported) {

            return;
        }

        if (!m) {

            m = {

                id: state.meetingId,

                title:
                    state.title || "Untitled meeting",

                date:
                    state.date ||
                    new Date().toISOString(),

                summary: "",

                decisions: "",

                actions: "",

                transcript: "",

                analysisImported: false
            };

            data.meetings.unshift(m);
        }

        const result = state.result;

        if (result) {

            if (typeof result.transcript === "string") {

                m.transcript = result.transcript;
            }

            if (state.status === "completed") {

                m.summary =
                    typeof result.summary === "string"
                        ? result.summary
                        : "";

                m.decisions =

                    Array.isArray(result.decisions)

                        ? result.decisions.join("\n")

                        : "";

                const tasks =

                    Array.isArray(result.tasks)

                        ? result.tasks

                        : [];

                m.actions = tasks.map(t => [

                    t.title,

                    "Assigned to: " +
                    (t.assignee || "Not specified"),

                    "Deadline: " +
                    (t.deadline || "Not specified")

                ].join("\n")).join("\n\n");

                tasks.forEach((t, index) => {

                    const taskId =
                        state.meetingId +
                        "-task-" + index;

                    const exists = data.tasks.some(

                        task => task.id === taskId
                    );

                    if (exists || !t.title) return;

                    data.tasks.unshift({

                        id: taskId,

                        meetingId: state.meetingId,

                        title: t.title,

                        assignee: t.assignee || "",

                        deadline: t.deadline || "",

                        priority: "Normal",

                        done: false
                    });
                });

                m.analysisImported = true;
            }
        }

        await save();
    };

    if (navigator.locks) {

        await navigator.locks.request(

            "voicescribe-meeting-import",

            persist
        );

    } else {

        await persist();
    }
}

// ==========================================
// SYNCHRONIZE BACKGROUND STATE
// ==========================================

async function applyRecordingState(nextState) {

    if (!nextState?.status) return;

    const previous = recordingState;

    recordingState = {

        ...recordingState,

        ...nextState
    };

    busy = [

        "starting",

        "stopping",

        "processing"

    ].includes(recordingState.status);

    updateRecordingControls();

    const status = recordingState.status;

    if (

        [
            "starting",
            "recording",
            "paused"
        ].includes(status)

    ) {

        if (recordingState.title) {

            $("meeting-title").value =
                recordingState.title;
        }

        if (page !== "live") {

            go("live", true);
        }

        return;
    }

    if (

        status === "stopping" ||

        status === "processing"

    ) {

        selected = recordingState.meetingId;

        $("processing-title").textContent =
            "Processing meeting";

        $("processing-status").textContent =
            "Uploading audio and generating notes…";

        $("open-insights").disabled = true;

        if (page !== "processing") {

            go("processing", true);
        }

        return;
    }

    if (status === "completed") {

        const existing = data.meetings.find(

            m => m.id === recordingState.meetingId
        );

        const alreadyImported =
            existing?.analysisImported === true;

        await storeMeetingResult(recordingState);

        busy = false;

        $("open-insights").disabled = false;

        $("processing-title").textContent =
            "Meeting processed";

        $("processing-status").textContent =
            "Your meeting insights are ready.";

        if (

            !alreadyImported ||

            [
                "processing",
                "live"
            ].includes(page)

        ) {

            selected = recordingState.meetingId;

            go("details", true);

        } else {

            refresh();
        }

        return;
    }

    if (status === "error") {

        busy = false;

        $("open-insights").disabled = false;

        if (

            recordingState.result?.transcript ||

            [
                "processing",
                "stopping"
            ].includes(previous.status) ||

            page === "processing"

        ) {

            await storeMeetingResult(
                recordingState
            );

            selected = recordingState.meetingId;

            $("processing-title").textContent =
                "Processing failed";

            $("processing-status").textContent =

                (
                    recordingState.error ||
                    "Meeting processing failed."
                ) +

                " Available notes have been preserved.";

            go("processing", true);

        } else if (

            previous.status === "starting" ||

            page === "live"

        ) {

            go("live", true);

            updateRecordingControls();
        }
    }
}

function queueState(state) {

    stateQueue = stateQueue

        .catch(console.error)

        .then(() => applyRecordingState(state));

    return stateQueue;
}

// ==========================================
// START RECORDING
// ==========================================

$("record-start").onclick = async () => {

    if (commandBusy || isActive()) return;

    if (!$("live-consent").checked) {

        $("record-status").textContent =
            "Please confirm participant consent.";

        return;
    }

    commandBusy = true;

    updateRecordingControls();

    $("record-status").textContent =
        "Connecting to background recorder...";

    try {

        const response = await sendCommand(

            "START_RECORDING",

            {

                consent: true,

                title:

                    $("meeting-title").value.trim() ||

                    "Untitled meeting"
            }
        );

        if (response.state) {

            await queueState(response.state);
        }

    } catch (error) {

        $("record-status").textContent =

            "Capture unavailable: " +

            error.message;

        $("notice").textContent =

            "Open Google Meet and click the VoiceScribe icon again if capture authorization has expired.";

    } finally {

        commandBusy = false;

        $("record-start").disabled = isActive();

        const active = [

            "recording",

            "paused"

        ].includes(recordingState.status);

        $("record-pause").disabled = !active;

        $("record-stop").disabled = !active;

        $("mic-toggle").disabled = !active;
    }
};

// ==========================================
// PAUSE / RESUME / STOP / MICROPHONE
// ==========================================

async function recordingCommand(action) {

    if (commandBusy) return;

    commandBusy = true;

    updateRecordingControls();

    let commandError = null;

    try {

        const response = await sendCommand(action);

        if (response.state) {

            await queueState(response.state);
        }

    } catch (error) {

        commandError = error.message;

    } finally {

        commandBusy = false;

        updateRecordingControls();

        if (commandError) {

            $("record-status").textContent =
                commandError;
        }
    }
}

$("record-pause").onclick = () => {

    recordingCommand(

        recordingState.status === "paused"

            ? "RESUME_RECORDING"

            : "PAUSE_RECORDING"
    );
};

$("record-stop").onclick = () => {

    recordingCommand("STOP_RECORDING");
};

$("mic-toggle").onclick = () => {

    recordingCommand("TOGGLE_MIC");
};

// ==========================================
// AUDIO DOWNLOAD
// ==========================================

$("download-audio").onclick = () => {

    $("detail-status").textContent =

        "Audio download from background recordings will be available after recording storage is integrated.";
};

// ==========================================
// BACKGROUND STATE LISTENERS
// ==========================================

if (isExtension()) {

    chrome.runtime.onMessage.addListener(

        message => {

            if (

                message?.action ===
                "RECORDING_STATE_CHANGED"

            ) {

                queueState(message.state)

                    .catch(console.error);
            }

            return false;
        }
    );

    chrome.storage.onChanged.addListener(

        (changes, area) => {

            if (

                area === "local" &&

                changes[storageKey]?.newValue

            ) {

                data = {

                    ...data,

                    ...changes[storageKey].newValue
                };

                refresh();
            }
        }
    );
}

// ==========================================
// RESTORE EXISTING RECORDING
// ==========================================

async function restoreRecording() {

    if (!isExtension()) return;

    try {

        const response = await sendCommand(

            "GET_RECORDING_STATE"
        );

        if (response.state) {

            await queueState(response.state);
        }

    } catch (error) {

        console.warn(

            "Could not restore recording state:",

            error
        );
    }
}

// ==========================================
// PROCEDURAL BLACK LIQUID BACKGROUND
// ORIGINAL VISUAL DESIGN RETAINED
// ==========================================

const water = $("water");
const gl = water.getContext("webgl");

let program = null;
let timeLoc = null;
let resLoc = null;

if (gl) {

    try {

        const vs =
            "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

        const fs = `precision mediump float;uniform vec2 resolution;uniform float time;float surface(vec2 p){return .22*sin(p.y*3.2+p.x*.65+time*.45+.8*sin(p.x*1.7-time*.2))+.10*sin(p.y*6.3-p.x*1.8-time*.38)+.055*sin(p.y*10.5+p.x*3.3+time*.55)+.025*sin(p.y*18.+p.x*5.+time*.3);}void main(){vec2 uv=gl_FragCoord.xy/resolution;float d=uv.y;vec2 p=vec2((uv.x-.5)*5.5/(1.+d*.65),d*9.+d*d*6.);float h=surface(p);vec3 n=normalize(vec3(-(surface(p+vec2(.012,0.))-h)/.012*.65,1.,-(surface(p+vec2(0.,.012))-h)/.012*.65));vec3 r=reflect(-normalize(vec3((uv.x-.5)*.4,.55,1.)),n);float b=pow(max(dot(r,normalize(vec3(-.2,.85,-.5))),0.),9.);float s=pow(max(dot(r,normalize(vec3(.4,.8,-.45))),0.),65.);float v=(r.z+.32)*5.;float c=.012+b*.15+s*.65+exp(-v*v)*.09;gl_FragColor=vec4(vec3(c),1.);}`;

        function compile(type, src) {

            const s = gl.createShader(type);

            gl.shaderSource(s, src);

            gl.compileShader(s);

            if (

                !gl.getShaderParameter(

                    s,

                    gl.COMPILE_STATUS
                )

            ) {

                throw Error(
                    gl.getShaderInfoLog(s)
                );
            }

            return s;
        }

        program = gl.createProgram();

        gl.attachShader(

            program,

            compile(gl.VERTEX_SHADER, vs)
        );

        gl.attachShader(

            program,

            compile(gl.FRAGMENT_SHADER, fs)
        );

        gl.linkProgram(program);

        if (

            !gl.getProgramParameter(

                program,

                gl.LINK_STATUS
            )

        ) {

            throw Error("Shader link failed");
        }

        gl.useProgram(program);

        const b = gl.createBuffer();

        gl.bindBuffer(gl.ARRAY_BUFFER, b);

        gl.bufferData(

            gl.ARRAY_BUFFER,

            new Float32Array([

                -1, -1,

                 1, -1,

                -1,  1,

                 1,  1

            ]),

            gl.STATIC_DRAW
        );

        const p = gl.getAttribLocation(

            program,

            "p"
        );

        gl.enableVertexAttribArray(p);

        gl.vertexAttribPointer(

            p,

            2,

            gl.FLOAT,

            false,

            0,

            0
        );

        timeLoc = gl.getUniformLocation(

            program,

            "time"
        );

        resLoc = gl.getUniformLocation(

            program,

            "resolution"
        );

    } catch {

        program = null;
    }
}

// ==========================================
// ORIGINAL WELCOME SCREEN ANIMATION
// ==========================================

const ctx = $("core").getContext("2d");

let frame = null;
let last = 0;

function draw(t) {

    if (program) {

        gl.uniform1f(timeLoc, t);

        gl.drawArrays(

            gl.TRIANGLE_STRIP,

            0,

            4
        );
    }

    if (page === "welcome" && ctx) {

        ctx.setTransform(2, 0, 0, 2, 0, 0);

        ctx.clearRect(0, 0, 320, 270);

        const g = ctx.createLinearGradient(

            60, 60, 260, 220
        );

        [

            "#666",

            "#eee",

            "#777",

            "#ddd",

            "#555"

        ].forEach(

            (c, i) => g.addColorStop(i / 4, c)
        );

        ctx.strokeStyle = g;

        ctx.lineWidth = 0.65;

        ctx.globalAlpha = 0.65;

        for (let j = 0; j < 46; j++) {

            const a =

                (j / 46) * Math.PI * 2;

            ctx.beginPath();

            for (let k = 0; k <= 180; k++) {

                const u =

                    (k / 180) * Math.PI * 2;

                const r =

                    69 +

                    15 * Math.sin(3 * u + a + t) +

                    7 * Math.cos(5 * u - t + a);

                const x =

                    (r + 13 * Math.cos(a)) *

                    Math.cos(u);

                const y =

                    (r + 13 * Math.cos(a)) *

                    Math.sin(u);

                const z =

                    22 * Math.sin(a) +

                    12 * Math.sin(3 * u + t);

                const ang =

                    0.3 * Math.sin(t * 0.6);

                const X =

                    160 +

                    x * Math.cos(ang) +

                    z * Math.sin(ang);

                const Y =

                    135 +

                    y * 0.87 +

                    z * 0.42 +

                    4 * Math.sin(t);

                k

                    ? ctx.lineTo(X, Y)

                    : ctx.moveTo(X, Y);
            }

            ctx.stroke();
        }
    }
}

function animate(ms) {

    frame = null;

    if (document.hidden) return;

    if (ms - last >= 33) {

        last = ms;

        draw(ms * 0.0005);
    }

    if (

        onboarding.has(page) &&

        data.animations &&

        !reduced.matches

    ) {

        frame = requestAnimationFrame(animate);
    }
}

function drawOnce() {

    if (frame !== null) {

        cancelAnimationFrame(frame);
    }

    frame = null;

    draw(0);

    if (

        !document.hidden &&

        onboarding.has(page) &&

        data.animations &&

        !reduced.matches

    ) {

        frame = requestAnimationFrame(animate);
    }
}

function resize() {

    if (program) {

        const scale = Math.min(

            1,

            520 / innerWidth,

            900 / innerHeight
        );

        water.width = Math.max(

            1,

            Math.round(innerWidth * scale)
        );

        water.height = Math.max(

            1,

            Math.round(innerHeight * scale)
        );

        gl.viewport(

            0,

            0,

            water.width,

            water.height
        );

        gl.uniform2f(

            resLoc,

            water.width,

            water.height
        );
    }

    drawOnce();
}

window.addEventListener("resize", resize);

document.addEventListener(

    "visibilitychange",

    drawOnce
);

water.addEventListener(

    "webglcontextlost",

    e => {

        e.preventDefault();

        program = null;

        water.style.display = "none";
    }
);

// ==========================================
// APPLICATION INITIALIZATION
// ==========================================

(async () => {

    await load();

    resize();

    go("splash", true);

    updateRecordingControls();

    await restoreRecording();

    setInterval(clock, 250);

    setTimeout(() => {

        if (page === "splash") {

            go("welcome");
        }

    }, 1800);

})();

$("insight-title").nextElementSibling.textContent =

    "Review or edit your meeting notes.";

$("settings").querySelectorAll("article")[2]

    .querySelector("p").textContent =

    "Notes and tasks are stored locally. With consent, audio is sent to the local backend and configured AI services for processing.";
