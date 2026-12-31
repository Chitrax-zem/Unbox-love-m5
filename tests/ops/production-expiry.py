"""Offline only. Python 3.10+ and PyYAML. Never connects to Atlas or the store."""
import contextlib, http.client, io, json, os, ssl, unittest
from unittest.mock import patch
from pathlib import Path
import yaml

wf = yaml.safe_load((Path(__file__).resolve().parents[2] / ".github/workflows/production-expiry.yml").read_text())
job = wf["jobs"]["recover"]
step, = job["steps"]
script = compile(step["run"], "expiry-step", "exec")
target = "https://unbox-love-production.netlify.app"
fake = "x" * 44
clean = dict(scanned=1, released=1, alreadyHandled=0, notDue=0, errors=0, deferred=0, truncated=False)

class Recovery(unittest.TestCase):
    def test_disabled_and_isolated(self):
        self.assertEqual(wf["on"], {"workflow_dispatch": {}})
        self.assertEqual(wf["permissions"], {})
        self.assertTrue(job["if"].startswith("${{ false &&"))
        self.assertIn("default_branch", job["if"])
        self.assertIn("vars.PRODUCTION_RECOVERY_ENABLED", job["if"])
        self.assertEqual(step["env"], {"RECOVERY_SECRET":"${{ secrets.PRODUCTION_CRON_SECRET }}",
                                        "TARGET":"${{ vars.PRODUCTION_APP_ORIGIN }}"})
        self.assertEqual(step["shell"],"python")
        self.assertNotIn("${{",step["run"])

    def check(self, *, origin=target, secret=fake, status=200, body=None, mime="application/json; charset=utf-8",
              timeout=False, success=False, calls=1, **changes):
        report = dict(clean, **changes)
        if body is None:
            body = json.dumps({"report":report,"private":"private-marker"}).encode()
        out = io.StringIO()
        with patch.dict(os.environ, {"TARGET":origin, "RECOVERY_SECRET":secret}, clear=True), \
             patch.object(http.client,"HTTPSConnection") as cls, \
             patch("socket.getaddrinfo",side_effect=AssertionError("No DNS")), \
             contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            client = cls.return_value
            res = client.getresponse.return_value
            res.status = status
            res.getheader.return_value = mime
            res.read.return_value = body
            if timeout:
                client.getresponse.side_effect = TimeoutError("private-marker")
            if success:
                exec(script,{})
                self.assertEqual(json.loads(out.getvalue()), clean)
            else:
                with self.assertRaises(SystemExit) as err:
                    exec(script,{})
                out.write(str(err.exception))
            self.assertEqual(cls.call_count,calls)
            self.assertEqual(client.request.call_count,calls)
            if calls:
                self.assertEqual(cls.call_args.args[0],target[8:])
                self.assertEqual(cls.call_args.kwargs["context"].verify_mode,ssl.CERT_REQUIRED)
                self.assertTrue(cls.call_args.kwargs["context"].check_hostname)
                self.assertEqual(client.request.call_args.args,("POST","/api/cron/expire-reservations"))
                self.assertEqual(client.request.call_args.kwargs["headers"]["Authorization"],"Bearer "+fake)
                client.close.assert_called_once()
            self.assertNotIn(fake,out.getvalue())
            self.assertNotIn("private-marker",out.getvalue())

    def test_clean(self): self.check(success=True)
    def test_no_target(self): self.check(origin="",calls=0)
    def test_preview(self): self.check(origin="https://deploy-preview-11--unbox-love-preview.netlify.app",calls=0)
    def test_lookalike(self): self.check(origin=target+".invalid",calls=0)
    def test_http(self): self.check(origin=target.replace("https:", "http:"),calls=0)
    def test_missing(self): self.check(secret="",calls=0)
    def test_short(self): self.check(secret="a"*31,calls=0)
    def test_newline(self): self.check(secret=fake+"\n",calls=0)
    def test_redirect(self): self.check(status=307)
    def test_timeout(self): self.check(timeout=True)
    def test_denied(self): self.check(status=401)
    def test_unavailable(self): self.check(status=503)
    def test_html(self): self.check(mime="text/html")
    def test_large(self): self.check(body=b" "*16385)
    def test_malformed(self): self.check(body=b"private-marker")
    def test_duplicate(self): self.check(body=b'{"report":{}, "report":'+json.dumps(clean).encode()+b'}')
    def test_missing_field(self): self.check(body=b'{"report":{}}')
    def test_boolean(self): self.check(released=True)
    def test_negative(self): self.check(scanned=-1)
    def test_fraction(self): self.check(scanned=0.5)
    def test_failure(self): self.check(errors=1)
    def test_incomplete(self): self.check(truncated=True)
    def test_deferred(self): self.check(deferred=1)

if __name__ == "__main__":
    unittest.main()
