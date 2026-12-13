# Music upload helper for the bundled Light CLI runtime.
#
# `light music upload` draws a terminal progress bar, which is no use to a
# GUI. Its underlying library (light_api) reports progress through callbacks,
# so this drives that library directly and prints one JSON object per line
# on stdout for light.js to turn into live progress:
#
#   {"event":"plan","total":N,"skipped":[names],"missing":[paths]}
#   {"event":"start","name":"a.mp3","index":1,"total":N}
#   {"event":"progress","name":"a.mp3","pct":42}
#   {"event":"convert","name":"a.flac"}
#   {"event":"result","name":"a.mp3","success":true,"error":null}
#   {"event":"done","uploaded":N,"failed":M,"skipped":K}
#
# `status` prints one {"data": {...}, "error": null} object with the
# account's audio-processing counters. Light's servers keep processing
# tracks (reading tags, making them playable) for a while after the upload
# itself finishes, and a track only shows up in `music list` once that's
# done — `processing` is how the app knows to keep waiting.
#
# Same credential/device-selection flags as `light` itself.
import argparse
import json
import os
import sys
import threading

from light_api.client import Light

_lock = threading.Lock()


def emit(obj):
    with _lock:
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()


def cmd_upload(light, args):
    music = light.music
    files, missing = music.filter_valid_tracks(music.expand_music_paths(list(args.paths), True))
    matches = music.find_upload_matches(files) if files else {}
    skipped = [os.path.basename(f) for f in files if f in matches]
    to_upload = [f for f in files if f not in matches]
    emit({"event": "plan", "total": len(to_upload), "skipped": skipped, "missing": missing})
    if not to_upload:
        emit({"event": "done", "uploaded": 0, "failed": 0, "skipped": len(skipped)})
        return

    last_pct = {}

    def on_file_start(index, total, path):
        emit({"event": "start", "name": os.path.basename(path), "index": index, "total": total})

    def on_convert(path):
        emit({"event": "convert", "name": os.path.basename(path)})

    def on_progress(path, filename, sent, total):
        pct = int(sent / total * 100) if total else 100
        # Only report when it moves by a couple of percent, to keep the
        # event stream (and the app's redraws) modest.
        if pct != 100 and pct - last_pct.get(path, -10) < 2:
            return
        last_pct[path] = pct
        emit({"event": "progress", "name": os.path.basename(path), "pct": pct})

    results = music.upload_tracks(
        to_upload,
        convert_flac=True,
        max_concurrent=3,
        on_progress=on_progress,
        on_convert=on_convert,
        on_file_start=on_file_start,
    )
    for r in results:
        emit({"event": "result", "name": os.path.basename(r.file), "success": bool(r.success), "error": r.error})
    emit({
        "event": "done",
        "uploaded": sum(1 for r in results if r.success),
        "failed": sum(1 for r in results if not r.success),
        "skipped": len(skipped),
    })


def cmd_status(light, args):
    cap = light.music.get_capacity()
    return {
        "processing": cap.processing_count,
        "failed": cap.failed_count,
        "total": cap.total_capacity,
        "used": cap.used_capacity,
        "remaining": cap.remaining_capacity,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["upload", "status"])
    parser.add_argument("paths", nargs="*")
    parser.add_argument("--email", default=None)
    parser.add_argument("--email-file", default=None)
    parser.add_argument("--password", default=None)
    parser.add_argument("--password-file", default=None)
    parser.add_argument("--phone-number", default=None)
    parser.add_argument("--phone-number-file", default=None)
    parser.add_argument("--device-id", default=None)
    parser.add_argument("--device-id-file", default=None)
    args = parser.parse_args()

    try:
        with Light(
            email=args.email,
            email_file=args.email_file,
            password=args.password,
            password_file=args.password_file,
            phone=args.phone_number,
            phone_file=args.phone_number_file,
            device_id=args.device_id,
            device_id_file=args.device_id_file,
        ) as light:
            if args.command == "upload":
                cmd_upload(light, args)
            else:
                print(json.dumps({"data": cmd_status(light, args), "error": None}))
    except Exception as e:
        if args.command == "upload":
            emit({"event": "error", "error": str(e)})
        else:
            print(json.dumps({"data": None, "error": str(e)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
