"""Local stand-in for model APIs, for smoke tests without network or credentials.

Serves the OpenAI Chat Completions, OpenAI Responses and Anthropic Messages
APIs, streaming and not. Every reply is the text in --reply. Every request is
appended to --log as one JSON line: method, path, headers and body.

Usage: mock-model-api --port-file PATH --log PATH [--port N] [--reply TEXT]
Listens on 127.0.0.1 on --port (default: a free port) and writes the port to
--port-file once it accepts connections.
"""

import argparse
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

USAGE_OPENAI = {"prompt_tokens": 10, "completion_tokens": 1, "total_tokens": 11}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port-file", required=True)
    parser.add_argument("--log", required=True)
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--reply", default="OK")
    args = parser.parse_args()

    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *values: object) -> None:
            sys.stderr.write("mock-model-api: " + format % values + "\n")

        def record(self, body: object) -> None:
            entry = {
                "method": self.command,
                "path": self.path,
                "headers": {k.lower(): v for k, v in self.headers.items()},
                "body": body,
            }
            with lock, open(args.log, "a", encoding="utf-8") as log:
                log.write(json.dumps(entry) + "\n")

        def read_body(self) -> object:
            length = int(self.headers.get("content-length") or 0)
            raw = self.rfile.read(length) if length else b""
            if not raw:
                return None
            try:
                return json.loads(raw)
            except ValueError:
                return raw.decode("utf-8", "replace")

        def send_json(self, status: int, payload: object) -> None:
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def send_sse(self, events: list[tuple[str | None, object]]) -> None:
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("cache-control", "no-cache")
            self.send_header("connection", "close")
            self.end_headers()
            for event, data in events:
                chunk = ""
                if event:
                    chunk += f"event: {event}\n"
                payload = data if isinstance(data, str) else json.dumps(data)
                chunk += f"data: {payload}\n\n"
                self.wfile.write(chunk.encode())
                self.wfile.flush()
            self.close_connection = True

        def do_GET(self) -> None:
            self.record(None)
            path = self.path.split("?")[0].rstrip("/")
            if path.endswith("/models"):
                self.send_json(
                    200,
                    {
                        "object": "list",
                        "data": [{"id": "mock-model", "object": "model", "owned_by": "mock"}],
                    },
                )
            else:
                self.send_json(404, {"error": {"message": f"no route for GET {self.path}"}})

        def do_POST(self) -> None:
            body = self.read_body()
            self.record(body)
            request = body if isinstance(body, dict) else {}
            path = self.path.split("?")[0].rstrip("/")
            model = request.get("model", "mock-model")
            stream = bool(request.get("stream"))
            if path.endswith("/chat/completions"):
                self.chat(model, stream)
            elif path.endswith("/responses"):
                self.openai_responses(model, stream)
            elif path.endswith("/messages/count_tokens"):
                self.send_json(200, {"input_tokens": 10})
            elif path.endswith("/messages"):
                self.messages(model, stream)
            else:
                self.send_json(404, {"error": {"message": f"no route for POST {self.path}"}})

        def chat(self, model: str, stream: bool) -> None:
            created = int(time.time())
            base = {"id": "chatcmpl-mock", "created": created, "model": model}
            if not stream:
                self.send_json(
                    200,
                    base
                    | {
                        "object": "chat.completion",
                        "choices": [
                            {
                                "index": 0,
                                "message": {"role": "assistant", "content": args.reply},
                                "finish_reason": "stop",
                            }
                        ],
                        "usage": USAGE_OPENAI,
                    },
                )
                return
            chunk = base | {"object": "chat.completion.chunk"}
            self.send_sse(
                [
                    (None, chunk | {"choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}]}),
                    (None, chunk | {"choices": [{"index": 0, "delta": {"content": args.reply}}]}),
                    (None, chunk | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}),
                    (None, chunk | {"choices": [], "usage": USAGE_OPENAI}),
                    (None, "[DONE]"),
                ]
            )

        def openai_responses(self, model: str, stream: bool) -> None:
            message = {
                "type": "message",
                "id": "msg_mock",
                "status": "completed",
                "role": "assistant",
                "content": [{"type": "output_text", "text": args.reply, "annotations": []}],
            }
            usage = {
                "input_tokens": 10,
                "input_tokens_details": {"cached_tokens": 0},
                "output_tokens": 1,
                "output_tokens_details": {"reasoning_tokens": 0},
                "total_tokens": 11,
            }
            response = {
                "id": "resp_mock",
                "object": "response",
                "created_at": int(time.time()),
                "model": model,
                "status": "completed",
                "output": [message],
                "usage": usage,
            }
            if not stream:
                self.send_json(200, response)
                return
            in_progress = response | {"status": "in_progress", "output": [], "usage": None}
            self.send_sse(
                [
                    ("response.created", {"type": "response.created", "response": in_progress}),
                    (
                        "response.output_item.added",
                        {
                            "type": "response.output_item.added",
                            "output_index": 0,
                            "item": message | {"status": "in_progress", "content": []},
                        },
                    ),
                    (
                        "response.output_text.delta",
                        {
                            "type": "response.output_text.delta",
                            "item_id": "msg_mock",
                            "output_index": 0,
                            "content_index": 0,
                            "delta": args.reply,
                        },
                    ),
                    (
                        "response.output_item.done",
                        {"type": "response.output_item.done", "output_index": 0, "item": message},
                    ),
                    ("response.completed", {"type": "response.completed", "response": response}),
                ]
            )

        def messages(self, model: str, stream: bool) -> None:
            usage = {"input_tokens": 10, "output_tokens": 1}
            message = {
                "id": "msg_mock",
                "type": "message",
                "role": "assistant",
                "model": model,
                "content": [{"type": "text", "text": args.reply}],
                "stop_reason": "end_turn",
                "stop_sequence": None,
                "usage": usage,
            }
            if not stream:
                self.send_json(200, message)
                return
            self.send_sse(
                [
                    (
                        "message_start",
                        {
                            "type": "message_start",
                            "message": message
                            | {"content": [], "stop_reason": None, "usage": usage | {"output_tokens": 0}},
                        },
                    ),
                    (
                        "content_block_start",
                        {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
                    ),
                    (
                        "content_block_delta",
                        {
                            "type": "content_block_delta",
                            "index": 0,
                            "delta": {"type": "text_delta", "text": args.reply},
                        },
                    ),
                    ("content_block_stop", {"type": "content_block_stop", "index": 0}),
                    (
                        "message_delta",
                        {
                            "type": "message_delta",
                            "delta": {"stop_reason": "end_turn", "stop_sequence": None},
                            "usage": {"output_tokens": 1},
                        },
                    ),
                    ("message_stop", {"type": "message_stop"}),
                ]
            )

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.daemon_threads = True
    with open(args.port_file, "w", encoding="utf-8") as port_file:
        port_file.write(str(server.server_address[1]))
    server.serve_forever()


if __name__ == "__main__":
    main()
