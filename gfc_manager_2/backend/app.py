"""Independent GFC Manager 2.0 backend entrypoint.

This module intentionally does not import the legacy GFC application and does
not connect to a database until a separately reviewed data layer is added.
"""
import os

from flask import Flask, jsonify
from werkzeug.middleware.proxy_fix import ProxyFix


def create_app():
    secret_key = os.environ.get("GFC2_SECRET_KEY", "")
    if len(secret_key) < 32:
        raise RuntimeError("GFC2_SECRET_KEY must contain at least 32 characters.")

    app = Flask(__name__)
    app.config["SECRET_KEY"] = secret_key
    app.config["MAX_CONTENT_LENGTH"] = 1 * 1024 * 1024
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    @app.get("/api/health")
    def health():
        return jsonify(
            status="ok",
            application="gfc-manager-2.0",
            database="not_connected",
        )

    return app


app = create_app()
