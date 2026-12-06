import logging
import os
import platform
import subprocess
from pathlib import Path
from threading import Lock

from flask import (
    Flask,
    jsonify,
    request,
    send_from_directory
)

from flask_cors import CORS

from convert_audio import convert_audio, validate_audio
from summary import analyze_meeting, save_summary


# ==========================================
# VOICESCRIBE AI - BACKEND SERVER
# ==========================================

BASE_DIR = Path(__file__).resolve().parent

FRONTEND_FOLDER = BASE_DIR.parent / "frontend"
RECORDINGS_FOLDER = BASE_DIR / "recordings"

WEBM_PATH = RECORDINGS_FOLDER / "complete-meeting.webm"
WAV_PATH = RECORDINGS_FOLDER / "complete-meeting.wav"

TRANSCRIPT_PATH = BASE_DIR / "transcript.txt"
SUMMARY_PATH = BASE_DIR / "summary.txt"

WHISPER_SCRIPT = BASE_DIR / "whisper_api.py"
WHISPER_ENV = BASE_DIR / ".venv-whisper"

WHISPER_TIMEOUT = 1800

processing_lock = Lock()


# ==========================================
# WHISPER PYTHON ENVIRONMENT
# ==========================================

def get_whisper_python():

    custom_python = os.getenv("WHISPER_PYTHON")

    if custom_python:
        return Path(custom_python).expanduser().resolve()

    if platform.system() == "Windows":

        return (
            WHISPER_ENV
            / "Scripts"
            / "python.exe"
        )

    return (
        WHISPER_ENV
        / "bin"
        / "python"
    )


# ==========================================
# FLASK CONFIGURATION
# ==========================================

app = Flask(
    __name__,
    static_folder=str(FRONTEND_FOLDER),
    static_url_path="/static"
)

app.config["MAX_CONTENT_LENGTH"] = (
    250 * 1024 * 1024
)

CORS(app)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s"
)

RECORDINGS_FOLDER.mkdir(
    parents=True,
    exist_ok=True
)


# ==========================================
# FRONTEND ROUTES
# ==========================================

@app.get("/")
def index():

    return send_from_directory(
        FRONTEND_FOLDER,
        "index.html"
    )


@app.get("/style.css")
def stylesheet():

    return send_from_directory(
        FRONTEND_FOLDER,
        "style.css"
    )


@app.get("/script.js")
def javascript():

    return send_from_directory(
        FRONTEND_FOLDER,
        "script.js"
    )


# ==========================================
# HEALTH CHECK
# ==========================================

@app.get("/health")
def health():

    whisper_python = get_whisper_python()

    return jsonify({
        "success": True,
        "message": "VoiceScribe server is running!",
        "transcription_provider": "Whisper",
        "whisper_configured": (
            whisper_python.is_file()
            and WHISPER_SCRIPT.is_file()
        ),
        "sarvam_configured": bool(
            os.getenv("SARVAM_API_KEY")
        ),
        "gemini_configured": bool(
            os.getenv("GEMINI_API_KEY")
        ),
        "automatic_language_detection": True
    })


# ==========================================
# CLEAR PREVIOUS PROCESSING FILES
# ==========================================

def clear_previous_files():

    files = [
        WEBM_PATH,
        WAV_PATH,
        TRANSCRIPT_PATH,
        SUMMARY_PATH,
        BASE_DIR / "transcript.tmp",
        BASE_DIR / "summary.tmp"
    ]

    for file_path in files:

        file_path.unlink(
            missing_ok=True
        )

    app.logger.info(
        "Previous processing files cleared."
    )


# ==========================================
# SAVE TRANSCRIPT SAFELY
# ==========================================

def save_transcript(transcript: str):

    transcript = transcript.strip()

    if not transcript:

        raise ValueError(
            "Cannot save an empty transcript."
        )

    temporary_path = (
        BASE_DIR / "transcript.tmp"
    )

    temporary_path.write_text(
        transcript,
        encoding="utf-8"
    )

    temporary_path.replace(
        TRANSCRIPT_PATH
    )


# ==========================================
# WHISPER TRANSCRIPTION
# ==========================================

def transcribe_with_whisper(
    audio_path: Path,
    language=None
) -> str:

    whisper_python = get_whisper_python()

    if not whisper_python.is_file():

        raise FileNotFoundError(
            f"Whisper Python environment not found: "
            f"{whisper_python}"
        )

    if not WHISPER_SCRIPT.is_file():

        raise FileNotFoundError(
            "whisper_api.py was not found."
        )

    if not audio_path.is_file():

        raise FileNotFoundError(
            "Audio recording was not found."
        )

    # Prevent stale transcripts from being reused.

    TRANSCRIPT_PATH.unlink(
        missing_ok=True
    )

    (BASE_DIR / "transcript.tmp").unlink(
        missing_ok=True
    )

    app.logger.info(
        "Starting local Whisper transcription..."
    )

    app.logger.info(
        "Whisper interpreter: %s",
        whisper_python
    )

    app.logger.info(
        "Language: %s",
        language or "Automatic detection"
    )

    command = [
        str(whisper_python),
        str(WHISPER_SCRIPT),
        "--audio",
        str(audio_path.resolve())
    ]

    if language:

        command.extend([
            "--language",
            language
        ])

    environment = os.environ.copy()

    environment.pop(
        "PYTHONHOME",
        None
    )

    environment.pop(
        "PYTHONPATH",
        None
    )

    environment["PYTHONIOENCODING"] = "utf-8"

    # Ensure the Whisper environment and
    # Homebrew FFmpeg are available.

    path_entries = [
        str(whisper_python.parent)
    ]

    if platform.system() == "Darwin":

        path_entries.extend([
            "/opt/homebrew/bin",
            "/usr/local/bin"
        ])

    path_entries.append(
        environment.get("PATH", "")
    )

    environment["PATH"] = os.pathsep.join(
        path_entries
    )

    try:

        result = subprocess.run(
            command,
            cwd=str(BASE_DIR),
            env=environment,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=WHISPER_TIMEOUT,
            check=False
        )

    except subprocess.TimeoutExpired as error:

        raise RuntimeError(
            "Whisper transcription exceeded "
            "the processing time limit."
        ) from error

    if result.stderr:

        app.logger.info(
            "Whisper processing output:\n%s",
            result.stderr
        )

    if result.returncode != 0:

        TRANSCRIPT_PATH.unlink(
            missing_ok=True
        )

        raise RuntimeError(
            f"Whisper transcription failed "
            f"with exit code {result.returncode}."
        )

    if not TRANSCRIPT_PATH.is_file():

        raise RuntimeError(
            "Whisper did not create transcript.txt."
        )

    transcript = TRANSCRIPT_PATH.read_text(
        encoding="utf-8"
    ).strip()

    if not transcript:

        raise RuntimeError(
            "Whisper returned an empty transcript."
        )

    app.logger.info(
        "Whisper transcription completed successfully."
    )

    return transcript


# ==========================================
# OPTIONAL SARVAM FALLBACK
# ==========================================

def transcribe_with_sarvam():

    from sarvam_api import transcribe_recording

    app.logger.info(
        "Starting optional Sarvam fallback."
    )

    transcript = transcribe_recording()

    if not transcript or not transcript.strip():

        raise RuntimeError(
            "Sarvam returned an empty transcript."
        )

    return transcript.strip()


# ==========================================
# AUDIO CONVERSION AND TRANSCRIPTION
# ==========================================

def create_transcript(
    recording_path: Path
):

    app.logger.info(
        "Converting recorded audio..."
    )

    convert_audio(
        recording_path,
        WAV_PATH
    )

    if not WAV_PATH.is_file():

        raise FileNotFoundError(
            "Converted WAV file was not created."
        )

    if WAV_PATH.stat().st_size <= 44:

        raise ValueError(
            "Converted audio file is empty."
        )

    validate_audio(WAV_PATH)

    app.logger.info(
        "Audio conversion completed."
    )

    # ======================================
    # PRIMARY TRANSCRIPTION - WHISPER
    # ======================================

    try:

        transcript = transcribe_with_whisper(
            WAV_PATH
        )

        provider = "Whisper"

    except Exception:

        app.logger.exception(
            "Whisper transcription failed."
        )

        # External fallback is disabled by default.

        fallback_enabled = (
            os.getenv(
                "ENABLE_SARVAM_FALLBACK",
                "false"
            ).lower()
            in ("true", "1", "yes")
        )

        if (
            fallback_enabled
            and os.getenv("SARVAM_API_KEY")
        ):

            app.logger.warning(
                "Switching to optional Sarvam fallback."
            )

            transcript = transcribe_with_sarvam()

            provider = "Sarvam AI"

        else:

            raise

    save_transcript(
        transcript
    )

    app.logger.info(
        "Transcription completed using %s.",
        provider
    )

    return transcript, provider


# ==========================================
# GENERATE MEETING ANALYSIS
# ==========================================

def create_meeting_analysis(
    transcript: str
):

    if not transcript or not transcript.strip():

        raise ValueError(
            "Cannot analyze an empty transcript."
        )

    app.logger.info(
        "Generating meeting insights using Gemini..."
    )

    analysis = analyze_meeting(
        transcript
    )

    if not isinstance(analysis, dict):

        raise RuntimeError(
            "Gemini returned an invalid analysis."
        )

    summary = analysis.get("summary")

    if (
        not isinstance(summary, str)
        or not summary.strip()
    ):

        raise RuntimeError(
            "Gemini returned an empty summary."
        )

    decisions = analysis.get(
        "decisions",
        []
    )

    tasks = analysis.get(
        "tasks",
        []
    )

    if not isinstance(decisions, list):

        raise RuntimeError(
            "Gemini returned invalid decisions."
        )

    if not isinstance(tasks, list):

        raise RuntimeError(
            "Gemini returned invalid tasks."
        )

    save_summary(
        summary
    )

    app.logger.info(
        "Meeting analysis generated successfully."
    )

    return {
        "summary": summary,
        "decisions": decisions,
        "tasks": tasks
    }


# ==========================================
# UPLOAD AND PROCESS RECORDING
# ==========================================

@app.post("/upload")
def upload_recording():

    if "file" not in request.files:

        return jsonify({
            "success": False,
            "error": "No recording received."
        }), 400

    recording = request.files["file"]

    if not recording.filename:

        return jsonify({
            "success": False,
            "error": "No filename received."
        }), 400

    # Prevent simultaneous processing from
    # overwriting the shared recording files.

    if not processing_lock.acquire(
        blocking=False
    ):

        return jsonify({
            "success": False,
            "error": (
                "Another meeting is currently "
                "being processed. Please wait."
            )
        }), 409

    try:

        # ==================================
        # STEP 1 - SAVE NEW RECORDING
        # ==================================

        try:

            clear_previous_files()

            recording.save(
                WEBM_PATH
            )

            if WEBM_PATH.stat().st_size == 0:

                raise ValueError(
                    "The uploaded recording is empty."
                )

            app.logger.info(
                "Recording saved successfully."
            )

            app.logger.info(
                "Recording size: %s bytes",
                WEBM_PATH.stat().st_size
            )

        except ValueError as error:

            return jsonify({
                "success": False,
                "error": str(error)
            }), 422

        except Exception:

            app.logger.exception(
                "Recording upload failed."
            )

            return jsonify({
                "success": False,
                "error": (
                    "Could not save the recording. "
                    "Check the backend terminal."
                )
            }), 500

        # ==================================
        # STEP 2 - WHISPER TRANSCRIPTION
        # ==================================

        try:

            transcript, provider = (
                create_transcript(WEBM_PATH)
            )

        except ValueError as error:

            return jsonify({
                "success": False,
                "error": str(error)
            }), 422

        except Exception:

            app.logger.exception(
                "Meeting transcription failed."
            )

            return jsonify({
                "success": False,
                "error": (
                    "Recording uploaded, but "
                    "transcription failed. "
                    "Check the backend terminal."
                )
            }), 502

        # ==================================
        # STEP 3 - GEMINI ANALYSIS
        # ==================================

        try:

            analysis = create_meeting_analysis(
                transcript
            )

        except Exception:

            app.logger.exception(
                "Meeting summary generation failed."
            )

            return jsonify({
                "success": False,
                "error": (
                    "The transcript is ready, "
                    "but Gemini could not generate "
                    "the summary."
                ),
                "transcript": transcript,
                "transcription_provider": provider,
                "can_retry_summary": True
            }), 503

        # ==================================
        # STEP 4 - RETURN MEETING RESULTS
        # ==================================

        app.logger.info(
            "Meeting processing completed successfully."
        )

        return jsonify({
            "success": True,
            "message": (
                "Recording processed successfully!"
            ),
            "saved_as": str(WEBM_PATH),
            "transcript": transcript,
            "summary": analysis["summary"],
            "decisions": analysis["decisions"],
            "tasks": analysis["tasks"],
            "transcription_provider": provider,
            "output_language": "en"
        })

    finally:

        processing_lock.release()


# ==========================================
# RETRY SUMMARY GENERATION
# ==========================================

@app.post("/retry-summary")
def retry_summary():

    if not processing_lock.acquire(
        blocking=False
    ):

        return jsonify({
            "success": False,
            "error": (
                "Another processing operation "
                "is currently running."
            )
        }), 409

    try:

        if not TRANSCRIPT_PATH.is_file():

            return jsonify({
                "success": False,
                "error": (
                    "No saved transcript is "
                    "available to summarize."
                )
            }), 404

        transcript = TRANSCRIPT_PATH.read_text(
            encoding="utf-8"
        ).strip()

        if not transcript:

            return jsonify({
                "success": False,
                "error": "Saved transcript is empty."
            }), 400

        try:

            analysis = create_meeting_analysis(
                transcript
            )

        except Exception:

            app.logger.exception(
                "Meeting summary retry failed."
            )

            return jsonify({
                "success": False,
                "error": (
                    "Gemini could not create the "
                    "summary. Please retry later."
                )
            }), 503

        return jsonify({
            "success": True,
            "transcript": transcript,
            "summary": analysis["summary"],
            "decisions": analysis["decisions"],
            "tasks": analysis["tasks"],
            "output_language": "en"
        })

    finally:

        processing_lock.release()


# ==========================================
# ERROR HANDLERS
# ==========================================

@app.errorhandler(413)
def upload_too_large(_error):

    return jsonify({
        "success": False,
        "error": (
            "Recording exceeds the 250 MB "
            "upload limit."
        )
    }), 413


# ==========================================
# START SERVER
# ==========================================

if __name__ == "__main__":

    print("\n===================================")
    print("       VOICESCRIBE AI SERVER")
    print("===================================")

    print("Server: http://127.0.0.1:5000")
    print("Primary transcription: Whisper")
    print("Language detection: Automatic")
    print("Transcription language: Original speech")
    print("Summary generation: Gemini")
    print("Requested summary language: English")
    print("Optional fallback: Sarvam AI")

    print(
        "Whisper Python:",
        get_whisper_python()
    )

    print("===================================\n")

    app.run(
        host="127.0.0.1",
        port=5000,
        debug=False,
        threaded=True
    )