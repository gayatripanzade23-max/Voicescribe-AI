
'use strict';

// ==========================================
// VOICESCRIBE AI - OFFSCREEN AUDIO RECORDER
// ==========================================

const BACKEND_URL = 'http://127.0.0.1:5000';

let recorder = null;
let tabStream = null;
let micStream = null;
let audioContext = null;
let audioDestination = null;
let tabSource = null;
let micSource = null;
let micTrack = null;
let chunks = [];
let recordedBlob = null;

let state = {
    status: 'idle',
    meetingId: null,
    title: '',
    tabId: null,
    date: null,
    startedAt: null,
    elapsed: 0,
    micEnabled: true,
    error: null,
    result: null
};

let stateQueue = Promise.resolve();

// ==========================================
// RECORDING STATE MANAGEMENT
// ==========================================

function publishState() {

    const snapshot = JSON.parse(
        JSON.stringify(state)
    );

    stateQueue = stateQueue
        .catch(() => {})
        .then(async () => {

            // Offscreen documents cannot directly
            // access chrome.storage.
            // Delegate storage to the service worker.

            try {

                const response =
                    await chrome.runtime.sendMessage({
                        target: 'background-storage',
                        action: 'SAVE_RECORDING_STATE',
                        state: snapshot
                    });

                if (!response?.success) {

                    console.warn(
                        response?.error ||
                        'Could not save recording state.'
                    );
                }

            } catch (error) {

                console.warn(
                    '[VoiceScribe State Storage]',
                    error
                );
            }

            // Notify all available extension views.

            try {

                await chrome.runtime.sendMessage({
                    action: 'RECORDING_STATE_CHANGED',
                    state: snapshot
                });

            } catch {

                // The side panel may be closed.
            }
        });

    return stateQueue;
}

async function updateState(changes) {

    state = {
        ...state,
        ...changes
    };

    await publishState();
}

function getState() {

    return JSON.parse(
        JSON.stringify(state)
    );
}

// ==========================================
// SUPPORTED AUDIO FORMAT
// ==========================================

function getMimeType() {

    const formats = [
        'audio/webm;codecs=opus',
        'audio/webm'
    ];

    return formats.find(format =>

        MediaRecorder.isTypeSupported(format)

    ) || '';
}

// ==========================================
// RELEASE RECORDING RESOURCES
// ==========================================

async function cleanup() {

    if (recorder) {

        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;

        if (recorder.state !== 'inactive') {

            try {

                recorder.stop();

            } catch (error) {

                console.warn(error);
            }
        }
    }

    for (const source of [
        tabSource,
        micSource
    ]) {

        if (source) {

            try {

                source.disconnect();

            } catch {}
        }
    }

    for (const stream of [
        tabStream,
        micStream,
        audioDestination?.stream
    ]) {

        if (stream) {

            stream.getTracks().forEach(track => {

                track.onended = null;
                track.stop();
            });
        }
    }

    if (
        audioContext &&
        audioContext.state !== 'closed'
    ) {

        try {

            await audioContext.close();

        } catch (error) {

            console.warn(error);
        }
    }

    recorder = null;
    tabStream = null;
    micStream = null;
    audioContext = null;
    audioDestination = null;
    tabSource = null;
    micSource = null;
    micTrack = null;
    chunks = [];

    console.log(
        '[VoiceScribe] Recording resources released.'
    );
}

// ==========================================
// START BACKGROUND RECORDING
// ==========================================

async function startRecording(message) {

    if (
        [
            'starting',
            'recording',
            'paused',
            'stopping',
            'processing'
        ].includes(state.status)
    ) {

        throw new Error(
            'Another recording or processing operation is active.'
        );
    }

    if (!message.streamId) {

        throw new Error(
            'Google Meet capture authorization is missing.'
        );
    }

    recordedBlob = null;
    chunks = [];

    state = {
        status: 'starting',
        meetingId:
            message.meetingId ||
            crypto.randomUUID(),
        title:
            message.title ||
            'Untitled meeting',
        tabId: message.tabId,
        date: new Date().toISOString(),
        startedAt: null,
        elapsed: 0,
        micEnabled: true,
        error: null,
        result: null
    };

    try {

        // Capture the single-use stream ID promptly.

        tabStream =
            await navigator.mediaDevices.getUserMedia({

                audio: {
                    mandatory: {
                        chromeMediaSource: 'tab',
                        chromeMediaSourceId:
                            message.streamId
                    }
                },

                video: false
            });

        await publishState();

        if (!tabStream.getAudioTracks().length) {

            throw new Error(
                'No meeting audio track was available.'
            );
        }

        // Create the audio mixer.

        audioContext = new AudioContext();

        audioDestination =
            audioContext.createMediaStreamDestination();

        tabSource =
            audioContext.createMediaStreamSource(
                tabStream
            );

        // Restore meeting playback.

        tabSource.connect(
            audioContext.destination
        );

        // Include meeting audio in recording.

        tabSource.connect(
            audioDestination
        );

        await audioContext.resume();

        // Capture the user's microphone.

        micStream =
            await navigator.mediaDevices.getUserMedia({

                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                },

                video: false
            });

        micTrack =
            micStream.getAudioTracks()[0];

        if (!micTrack) {

            throw new Error(
                'No microphone audio track was available.'
            );
        }

        micSource =
            audioContext.createMediaStreamSource(
                micStream
            );

        // Mix microphone and meeting audio.
        // Do not play microphone through speakers.

        micSource.connect(
            audioDestination
        );

        if (audioContext.state !== 'running') {

            throw new Error(
                'The audio mixer could not start.'
            );
        }

        const mimeType = getMimeType();

        recorder = mimeType

            ? new MediaRecorder(
                audioDestination.stream,
                { mimeType }
            )

            : new MediaRecorder(
                audioDestination.stream
            );

        // Collect recorded audio.

        recorder.ondataavailable = event => {

            if (
                event.data &&
                event.data.size > 0
            ) {

                chunks.push(event.data);
            }
        };

        // Handle recording errors.

        recorder.onerror = async event => {

            const error =
                event.error?.message ||
                'An audio recording error occurred.';

            await updateState({
                status: 'error',
                startedAt: null,
                error
            });

            await cleanup();
        };

        // Process recording after stopping.

        recorder.onstop = async () => {

            if (state.status === 'error') return;

            await processRecording();
        };

        // Stop if the captured tab ends.

        tabStream.getAudioTracks().forEach(track => {

            track.onended = () => {

                if (
                    recorder &&
                    recorder.state !== 'inactive'
                ) {

                    stopRecording().catch(
                        console.error
                    );
                }
            };
        });

        if (
            !tabStream.getAudioTracks().some(
                track => track.readyState === 'live'
            )
        ) {

            throw new Error(
                'The meeting audio stream has ended.'
            );
        }

        recorder.start(1000);

        await updateState({
            status: 'recording',
            startedAt: Date.now(),
            elapsed: 0,
            micEnabled: true
        });

        console.log(
            '[VoiceScribe] Background recording started.'
        );

        return {
            success: true,
            state: getState()
        };

    } catch (error) {

        await cleanup();

        await updateState({
            status: 'error',
            startedAt: null,
            error: error.message
        });

        throw error;
    }
}

// ==========================================
// PAUSE RECORDING
// ==========================================

async function pauseRecording() {

    if (
        !recorder ||
        recorder.state !== 'recording'
    ) {

        throw new Error(
            'No active recording can be paused.'
        );
    }

    const elapsed =
        state.elapsed +
        (Date.now() - state.startedAt);

    recorder.pause();

    await updateState({
        status: 'paused',
        elapsed,
        startedAt: null
    });

    return {
        success: true,
        state: getState()
    };
}

// ==========================================
// RESUME RECORDING
// ==========================================

async function resumeRecording() {

    if (
        !recorder ||
        recorder.state !== 'paused'
    ) {

        throw new Error(
            'No paused recording was found.'
        );
    }

    recorder.resume();

    await updateState({
        status: 'recording',
        startedAt: Date.now()
    });

    return {
        success: true,
        state: getState()
    };
}

// ==========================================
// MUTE / UNMUTE MICROPHONE
// ==========================================

async function toggleMicrophone() {

    if (
        !micTrack ||
        !['recording', 'paused'].includes(
            state.status
        )
    ) {

        throw new Error(
            'No active recording microphone was found.'
        );
    }

    micTrack.enabled = !micTrack.enabled;

    await updateState({
        micEnabled: micTrack.enabled
    });

    return {
        success: true,
        state: getState()
    };
}

// ==========================================
// STOP RECORDING
// ==========================================

async function stopRecording() {

    if (
        !recorder ||
        recorder.state === 'inactive' ||
        !['recording', 'paused'].includes(
            state.status
        )
    ) {

        throw new Error(
            'No active recording was found.'
        );
    }

    let elapsed = state.elapsed;

    if (
        state.status === 'recording' &&
        state.startedAt !== null
    ) {

        elapsed +=
            Date.now() - state.startedAt;
    }

    const publishing = updateState({
        status: 'stopping',
        elapsed,
        startedAt: null
    });

    recorder.stop();

    await publishing;

    return {
        success: true,
        state: getState()
    };
}

// ==========================================
// PROCESS RECORDED AUDIO
// ==========================================

async function processRecording() {

    if (state.status === 'processing') return;

    const mimeType =
        recorder?.mimeType ||
        'audio/webm';

    recordedBlob = new Blob(
        chunks.slice(),
        { type: mimeType }
    );

    try {

        const publishing = updateState({
            status: 'processing',
            startedAt: null,
            error: null
        });

        await cleanup();

        await publishing;

        if (!recordedBlob.size) {

            throw new Error(
                'No usable audio was captured.'
            );
        }

        console.log(
            '[VoiceScribe] Audio size:',
            recordedBlob.size,
            'bytes'
        );

        await uploadRecording();

    } catch (error) {

        await cleanup();

        await updateState({
            status: 'error',
            startedAt: null,
            error: error.message
        });

        console.error(
            '[VoiceScribe] Processing failed:',
            error
        );
    }
}

// ==========================================
// UPLOAD AUDIO TO FLASK
// ==========================================

async function uploadRecording() {

    const formData = new FormData();

    formData.append(
        'file',
        recordedBlob,
        'meeting-recording.webm'
    );

    console.log(
        '[VoiceScribe] Uploading recording...'
    );

    const response = await fetch(
        `${BACKEND_URL}/upload`,
        {
            method: 'POST',
            body: formData,
            signal: AbortSignal.timeout(900000)
        }
    );

    let result;

    try {

        result = await response.json();

    } catch {

        throw new Error(
            `Invalid backend response. HTTP ${response.status}`
        );
    }

    if (
        !result ||
        typeof result !== 'object' ||
        Array.isArray(result)
    ) {

        throw new Error(
            'Invalid meeting processing result.'
        );
    }

    if (
        !response.ok ||
        result.success !== true
    ) {

        // Preserve any available transcript
        // when summary generation fails.

        await updateState({
            result
        });

        throw new Error(
            result.error ||
            result.message ||
            `Processing failed. HTTP ${response.status}`
        );
    }

    await updateState({
        status: 'completed',
        result,
        error: null
    });

    console.log(
        '[VoiceScribe] Meeting processing completed.'
    );
}

// ==========================================
// HANDLE BACKGROUND COMMANDS
// ==========================================

chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {

        if (
            !message ||
            message.target !== 'offscreen'
        ) {

            return false;
        }

        const handle = async () => {

            switch (message.action) {

                case 'OFFSCREEN_START':

                    return await startRecording(
                        message
                    );

                case 'OFFSCREEN_STOP':

                    return await stopRecording();

                case 'OFFSCREEN_PAUSE':

                    return await pauseRecording();

                case 'OFFSCREEN_RESUME':

                    return await resumeRecording();

                case 'OFFSCREEN_TOGGLE_MIC':

                    return await toggleMicrophone();

                case 'OFFSCREEN_GET_STATE':

                    return {
                        success: true,
                        state: getState()
                    };

                default:

                    throw new Error(
                        'Unknown offscreen recording command.'
                    );
            }
        };

        handle()
            .then(sendResponse)
            .catch(error => {

                console.error(
                    '[VoiceScribe Offscreen]',
                    error
                );

                sendResponse({
                    success: false,
                    error: error.message,
                    state: getState()
                });
            });

        return true;
    }
);

console.log(
    '[VoiceScribe] Offscreen audio recorder initialized.'
);
