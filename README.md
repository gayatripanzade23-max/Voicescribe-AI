# VoiceScribe AI

VoiceScribe AI is an AI-powered Chrome extension
that transforms meeting conversations into
transcripts, summaries, decisions and actionable tasks.

## Features

- Google Meet audio recording
- Microphone audio capture
- Chrome Side Panel integration
- Recording timer and controls
- English speech-to-text transcription
- AI-generated meeting summaries
- Decision extraction
- Action item extraction
- Meeting history
- Task management
- Light, dark and system themes
- Animated onboarding screens
- Local workspace storage

## Technology Stack

- HTML5
- CSS3
- JavaScript
- Chrome Manifest V3
- Python Flask
- MLX Whisper
- Whisper Large V3 Turbo
- Google Gemini API
- FFmpeg
- Chrome Local Storage

## System Requirements

The current implementation is configured for
Apple Silicon macOS.

Verified development environment:

- Python 3.14.7 for the Flask backend
- Python 3.12.16 for MLX Whisper
- FFmpeg 9.1
- Google Chrome 116 or later
- Internet connection for Gemini analysis

## Project Structure

    VoiceScribe_integrated/
    |-- backend/
    |   |-- app.py
    |   |-- convert_audio.py
    |   |-- sarvam_api.py
    |   |-- summary.py
    |   |-- whisper_api.py
    |   |-- requirements.txt
    |   |-- requirements-whisper.txt
    |-- frontend/
    |   |-- index.html
    |   |-- script.js
    |   |-- style.css
    |-- background.js
    |-- manifest.json
    |-- offscreen.html
    |-- offscreen.js
    |-- .gitignore
    |-- README.md

## Installation

Install Python and FFmpeg before proceeding.

Create the backend virtual environment:

    cd backend
    python3.14 -m venv .venv
    .venv/bin/python -m pip install -r requirements.txt

Create the Whisper virtual environment:

    python3.12 -m venv .venv-whisper
    .venv-whisper/bin/python -m pip install -r requirements-whisper.txt

Configure the existing Gemini API credentials
using environment variables.

Never commit API keys to GitHub.

## Start the Backend

From the project root:

    cd backend
    .venv/bin/python app.py

Backend address:

    http://127.0.0.1:5000

Health endpoint:

    http://127.0.0.1:5000/health

## Install the Chrome Extension

1. Open Google Chrome.
2. Navigate to chrome://extensions.
3. Enable Developer Mode.
4. Click Load unpacked.
5. Select the VoiceScribe project root folder.
6. Pin VoiceScribe AI to the Chrome toolbar.

## Usage

1. Start the Flask backend.
2. Open Google Meet.
3. Join a meeting.
4. Click the VoiceScribe AI toolbar icon.
5. Confirm participant consent.
6. Start recording.
7. Stop recording when the meeting is complete.
8. Review the transcript, summary and action items.

## Privacy and Security

- Obtain participant consent before recording.
- Speech transcription is performed locally.
- Gemini processes meeting text for AI analysis.
- API keys must remain outside source control.
- Meeting recordings and transcripts are excluded
  from the Git repository.
- Workspace information is stored locally in Chrome.

## Deployment

The current version uses a local backend.

The host computer and Flask server must remain
running while VoiceScribe AI is being used.

No additional cloud hosting, Groq API or Supabase
account is required.

## Current Limitations

- MLX Whisper requires Apple Silicon.
- Windows backend compatibility is not verified.
- Meeting history is device-specific.
- Cloud synchronization is not implemented.
- Production authentication is not implemented.
- Fresh installation from dependency files
  requires independent verification.

## Project Status

Core recording, transcription, summarization
and action item extraction are implemented.

