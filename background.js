
'use strict';

// ==========================================
// VOICESCRIBE AI - BACKGROUND SERVICE WORKER
// ==========================================

const OFFSCREEN_PATH = 'offscreen.html';
const STATE_KEY = 'voicescribeRecordingState';
const CAPTURE_KEY = 'voicescribeCapture';

const ACTIVE_STATES = new Set([
    'starting',
    'recording',
    'paused',
    'stopping',
    'processing'
]);

let creatingOffscreen = null;
let authorizationPromise = null;
let starting = false;

// ==========================================
// GOOGLE MEET VALIDATION
// ==========================================

function isMeetTab(tab) {

    return (
        Number.isInteger(tab?.id) &&
        typeof tab.url === 'string' &&
        tab.url.startsWith('https://meet.google.com/')
    );
}

// ==========================================
// OFFSCREEN DOCUMENT MANAGEMENT
// ==========================================

async function getOffscreenContexts() {

    return chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [
            chrome.runtime.getURL(OFFSCREEN_PATH)
        ]
    });
}

async function ensureOffscreen() {

    const contexts = await getOffscreenContexts();

    if (contexts.length > 0) return;

    if (!creatingOffscreen) {

        creatingOffscreen = chrome.offscreen.createDocument({

            url: OFFSCREEN_PATH,

            reasons: ['USER_MEDIA'],

            justification:
                'Record consented Google Meet audio and microphone audio in the background.'

        }).finally(() => {

            creatingOffscreen = null;
        });
    }

    await creatingOffscreen;
}

// ==========================================
// TOOLBAR CONFIGURATION
// ==========================================

chrome.sidePanel.setPanelBehavior({
    openPanelOnActionClick: false
}).catch(console.error);

// ==========================================
// AUTHORIZE GOOGLE MEET TAB
// ==========================================

chrome.action.onClicked.addListener(tab => {

    if (!Number.isInteger(tab?.id)) return;

    // Open the side panel directly from
    // the user gesture.

    chrome.sidePanel.open({
        tabId: tab.id
    }).catch(console.error);

    // Store only the authorized tab ID.
    // Do not generate a stream ID yet.

    if (!isMeetTab(tab)) {

        authorizationPromise =
            chrome.storage.session.set({

                [CAPTURE_KEY]: {

                    ready: false,

                    error:
                        'Open Google Meet and click the VoiceScribe toolbar icon.'
                }
            });

    } else {

        authorizationPromise =
            chrome.storage.session.set({

                [CAPTURE_KEY]: {

                    ready: true,

                    tabId: tab.id,

                    authorizedAt: Date.now()
                }
            });
    }

    authorizationPromise.catch(console.error);
});

// ==========================================
// OFFSCREEN COMMUNICATION
// ==========================================

async function sendToOffscreen(action, payload = {}) {

    const response = await chrome.runtime.sendMessage({

        target: 'offscreen',

        action,

        ...payload
    });

    if (!response) {

        throw new Error(
            'The background recorder did not respond.'
        );
    }

    if (response.success === false) {

        throw new Error(
            response.error ||
            'Recording operation failed.'
        );
    }

    return response;
}

// ==========================================
// GET RECORDING STATE
// ==========================================

async function getRecordingState() {

    const contexts = await getOffscreenContexts();

    if (contexts.length > 0) {

        return sendToOffscreen(
            'OFFSCREEN_GET_STATE'
        );
    }

    const stored = await chrome.storage.session.get(
        STATE_KEY
    );

    let state = stored[STATE_KEY] || {
        status: 'idle'
    };

    if (ACTIVE_STATES.has(state.status)) {

        state = {

            ...state,

            status: 'error',

            startedAt: null,

            error:
                'The background recorder was interrupted.'
        };

        await chrome.storage.session.set({

            [STATE_KEY]: state
        });
    }

    return {

        success: true,

        state
    };
}

// ==========================================
// START RECORDING
// ==========================================

async function startRecording(message) {

    if (starting) {

        throw new Error(
            'Recording is already starting.'
        );
    }

    if (message.consent !== true) {

        throw new Error(
            'Participant consent is required.'
        );
    }

    starting = true;

    try {

        if (authorizationPromise) {

            await authorizationPromise;
        }

        // Read the authorized meeting tab.

        const stored = await chrome.storage.session.get(
            CAPTURE_KEY
        );

        const capture = stored[CAPTURE_KEY];

        if (
            !capture?.ready ||
            !Number.isInteger(capture.tabId)
        ) {

            throw new Error(

                capture?.error ||

                'Click the VoiceScribe toolbar icon while Google Meet is active.'
            );
        }

        // Verify that the meeting tab still exists.

        let tab;

        try {

            tab = await chrome.tabs.get(
                capture.tabId
            );

        } catch {

            throw new Error(
                'The authorized Google Meet tab is no longer available.'
            );
        }

        if (!isMeetTab(tab)) {

            throw new Error(
                'Open Google Meet and click the VoiceScribe toolbar icon again.'
            );
        }

        // IMPORTANT:
        // Prepare the offscreen recorder BEFORE
        // requesting the temporary stream ID.

        await ensureOffscreen();

        const existing = await sendToOffscreen(
            'OFFSCREEN_GET_STATE'
        );

        if (
            ACTIVE_STATES.has(
                existing.state?.status
            )
        ) {

            throw new Error(
                'Another recording or processing operation is active.'
            );
        }

        // Check whether Chrome already has
        // an active capture for this tab.

        const capturedTabs =
            await chrome.tabCapture.getCapturedTabs();

        const alreadyCaptured = capturedTabs.some(
            item =>

                item.tabId === tab.id &&

                (
                    item.status === 'active' ||
                    item.status === 'pending'
                )
        );

        if (alreadyCaptured) {

            throw new Error(
                'Google Meet is already being captured. Stop the existing capture before starting another.'
            );
        }

        const meetingId = crypto.randomUUID();

        const title =

            typeof message.title === 'string' &&
            message.title.trim()

                ? message.title.trim()

                : 'Untitled meeting';

        // IMPORTANT:
        // Generate a fresh stream ID only now.

        let streamId;

        try {

            streamId =
                await chrome.tabCapture.getMediaStreamId({

                    targetTabId: tab.id
                });

        } catch (error) {

            throw new Error(

                'Google Meet authorization failed: ' +

                error.message +

                '. Click the VoiceScribe toolbar icon again.'
            );
        }

        // Immediately consume the stream ID.
        // No storage writes or document creation
        // between authorization and consumption.

        return await sendToOffscreen(

            'OFFSCREEN_START',

            {

                streamId,

                tabId: tab.id,

                meetingId,

                title
            }
        );

    } finally {

        starting = false;
    }
}

// ==========================================
// FRONTEND COMMAND HANDLER
// ==========================================

chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {

        if (
            !message ||
            message.target !== 'background'
        ) {

            return false;
        }

        const handle = async () => {

            switch (message.action) {

                case 'START_RECORDING':

                    return startRecording(message);

                case 'STOP_RECORDING':

                    return sendToOffscreen(
                        'OFFSCREEN_STOP'
                    );

                case 'PAUSE_RECORDING':

                    return sendToOffscreen(
                        'OFFSCREEN_PAUSE'
                    );

                case 'RESUME_RECORDING':

                    return sendToOffscreen(
                        'OFFSCREEN_RESUME'
                    );

                case 'TOGGLE_MIC':

                    return sendToOffscreen(
                        'OFFSCREEN_TOGGLE_MIC'
                    );

                case 'GET_RECORDING_STATE':

                    return getRecordingState();

                default:

                    throw new Error(
                        'Unknown recording command.'
                    );
            }
        };

        handle()

            .then(sendResponse)

            .catch(error => {

                console.error(

                    '[VoiceScribe Background]',

                    error
                );

                sendResponse({

                    success: false,

                    error: error.message
                });
            });

        return true;
    }
);

// ==========================================
// OFFSCREEN STATE STORAGE BRIDGE
// ==========================================

chrome.runtime.onMessage.addListener(
    (message, sender, sendResponse) => {

        if (

            message?.target !==
                'background-storage' ||

            message?.action !==
                'SAVE_RECORDING_STATE'

        ) {

            return false;
        }

        if (

            sender.url !==
            chrome.runtime.getURL(OFFSCREEN_PATH)

        ) {

            sendResponse({

                success: false,

                error: 'Unauthorized sender.'
            });

            return false;
        }

        if (!message.state?.status) {

            sendResponse({

                success: false,

                error: 'Invalid recording state.'
            });

            return false;
        }

        chrome.storage.session.set({

            [STATE_KEY]: message.state

        }).then(() => {

            sendResponse({

                success: true
            });

        }).catch(error => {

            console.error(

                '[VoiceScribe Storage]',

                error
            );

            sendResponse({

                success: false,

                error: error.message
            });
        });

        return true;
    }
);

// ==========================================
// INVALIDATE AUTHORIZATION WHEN TAB CLOSES
// ==========================================

chrome.tabs.onRemoved.addListener(async tabId => {

    try {

        const stored =
            await chrome.storage.session.get(
                CAPTURE_KEY
            );

        if (stored[CAPTURE_KEY]?.tabId === tabId) {

            await chrome.storage.session.remove(
                CAPTURE_KEY
            );

            authorizationPromise = null;
        }

    } catch (error) {

        console.warn(error);
    }
});

console.log(
    '[VoiceScribe] Background service worker initialized.'
);
