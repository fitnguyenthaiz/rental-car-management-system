"""Zero-dependency HTTP server for AutoFlow Rental web app."""

import argparse
import http.server
import mimetypes
import os
import pathlib
import socketserver
import urllib.parse

WORKSPACE = pathlib.Path(__file__).resolve().parent
BRAIN_DIR = pathlib.Path(r"C:\Users\fitng\.gemini\antigravity\brain\b10c3765-84d3-4a13-9bca-07cbef16b6c1")

ASSET_MAP = {
    "car-vf3.jpg": BRAIN_DIR / "car_vf3_1795685603191.jpg",
    "car-mazda3.jpg": BRAIN_DIR / "car_mazda3_1795685609350.jpg",
    "car-carnival.jpg": BRAIN_DIR / "car_carnival_1795685619486.jpg",
    "car-accent.jpg": BRAIN_DIR / "scratch" / "assets" / "car-accent.jpg",
    "car-vios.jpg": BRAIN_DIR / "scratch" / "assets" / "car-vios.jpg",
    "car-vf8.jpg": BRAIN_DIR / "scratch" / "assets" / "car-vf8.jpg",
    "car-xpander.jpg": BRAIN_DIR / "scratch" / "assets" / "car-xpander.jpg",
    "car-veloz.jpg": BRAIN_DIR / "scratch" / "assets" / "car-veloz.jpg",
}

EXTRA_MIME = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
}

PUBLIC_PAGES = {
    "/": "/index.html",
    "/index.html": "/index.html",
    "/login": "/login.html",
    "/login.html": "/login.html",
    "/signup": "/signup.html",
    "/signup.html": "/signup.html",
    "/payment": "/payment.html",
    "/payment/": "/payment.html",
    "/payment.html": "/payment.html",
    "/dashboard": "/dashboard.html",
    "/dashboard.html": "/dashboard.html",
    "/admin.html": "/admin.html",
    "/ops.html": "/ops.html",
    "/dashboard/admin": "/admin.html",
    **{f"/dashboard/{role}": "/ops.html" for role in ("manager", "staff", "tech", "driver", "ops")},
}


def is_public_path(url_path):
    """Serve the frontend only; backend secrets and project documents are private."""
    decoded = urllib.parse.unquote(url_path)
    if "\\" in decoded or "\x00" in decoded:
        return False
    if any(part.startswith(".") for part in decoded.split("/") if part):
        return False
    if decoded in PUBLIC_PAGES:
        return True
    if decoded.startswith("/payment/"):
        payment_id = decoded[len("/payment/"):].removesuffix("/")
        return bool(payment_id) and len(payment_id) <= 128 and all(c.isascii() and (c.isalnum() or c in "_-") for c in payment_id)
    path = pathlib.PurePosixPath(decoded)
    parts = path.parts
    suffix = path.suffix.lower()
    allowed = (
        (len(parts) >= 3 and parts[1] == "js" and suffix in {".js", ".mjs"})
        or (len(parts) >= 3 and parts[1] == "css" and suffix == ".css")
        or (len(parts) == 4 and parts[1:3] == ("assets", "images") and suffix in {".jpg", ".jpeg", ".png", ".avif", ".webp", ".svg", ".gif", ".glb", ".gltf", ".bin"})
        or (len(parts) == 4 and parts[1:3] == ("assets", "vendor") and suffix in {".js", ".mjs", ".bin"})
    )
    return allowed and (WORKSPACE / decoded.lstrip("/")).resolve().is_relative_to(WORKSPACE)


class RentalAppHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WORKSPACE), **kwargs)

    def guess_type(self, path):
        ext = pathlib.Path(path).suffix.lower()
        if ext in EXTRA_MIME:
            return EXTRA_MIME[ext]
        guessed, _ = mimetypes.guess_type(path)
        return guessed or "application/octet-stream"

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if not is_public_path(parsed.path):
            self.send_error(404, "Not found")
            return
        rel_path = urllib.parse.unquote(parsed.path).lstrip("/")

        if rel_path.startswith("assets/images/"):
            filename = rel_path[len("assets/images/") :]
            local_file = WORKSPACE / "assets" / "images" / filename
            target = local_file if local_file.is_file() else ASSET_MAP.get(filename)
            if target and target.is_file():
                data = target.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", self.guess_type(str(target)))
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=3600")
                self.end_headers()
                if self.command != "HEAD":
                    self.wfile.write(data)
                return

        public_path = urllib.parse.unquote(parsed.path)
        self.path = "/payment.html" if public_path.startswith("/payment/") else PUBLIC_PAGES.get(public_path, self.path)
        if self.command == "HEAD":
            super().do_HEAD()
        else:
            super().do_GET()

    def do_HEAD(self):
        self.do_GET()

    def log_message(self, format, *args):
        return


class ReusableThreadingServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    os.chdir(WORKSPACE)
    server = ReusableThreadingServer(("127.0.0.1", args.port), RentalAppHandler)
    print(f"AutoFlow Rental serving at http://127.0.0.1:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
