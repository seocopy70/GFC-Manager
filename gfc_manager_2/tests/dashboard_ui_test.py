"""Static regression checks for the GFC2 dashboard layout and navigation."""
from pathlib import Path
import re
import unittest

PROJECT = Path(__file__).resolve().parents[1]
STATIC = PROJECT / "backend" / "static"
HTML = (STATIC / "index.html").read_text(encoding="utf-8")
CSS = (STATIC / "styles.css").read_text(encoding="utf-8")
APP = (STATIC / "app.js").read_text(encoding="utf-8")


class DashboardUiRegressionTests(unittest.TestCase):
    def test_dashboard_sections_and_navigation_exist(self):
        for view in ("dashboard", "customers", "contracts", "settings"):
            self.assertRegex(HTML, rf'data-view="{view}"')
        for element_id in (
            "dashboard-view", "customers-toolbar", "customers-stats",
            "customers-card", "contracts-view", "settings-view",
            "cashflowChart", "safetyRatioChart", "self-contract-analysis",
        ):
            self.assertIn(f'id="{element_id}"', HTML)

    def test_hidden_attribute_wins_over_dashboard_display_rule(self):
        self.assertRegex(CSS, r'(?m)^\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*\}')
        self.assertIn('$("#"+id).hidden=key!==view', APP)

    def test_dashboard_is_responsive(self):
        self.assertRegex(CSS, r'@media\s*\(max-width:\s*900px\)')
        self.assertRegex(CSS, r'@media\s*\(max-width:\s*560px\)')
        self.assertIn(".dashboard-primary-grid", CSS)
        self.assertIn(".dashboard-secondary-grid", CSS)
        self.assertIn(".dashboard-kpis", CSS)

    def test_financial_detail_dialog_has_independent_scrolling(self):
        self.assertIn(".dashboard-detail-modal[open]", CSS)
        self.assertRegex(CSS, r'\.dashboard-detail-body\s*\{[^}]*overflow-y\s*:\s*auto')
        self.assertRegex(CSS, r'\.dashboard-detail-body\s*\{[^}]*min-height\s*:\s*0')
        self.assertIn('id="dashboard-detail-body"', HTML)

    def test_static_assets_referenced_by_html_exist(self):
        for attr in ("src", "href"):
            for value in re.findall(rf'{attr}="([^"]+)"', HTML):
                if value.startswith(("https://", "http://", "#", "data:")):
                    continue
                # Flask mounts STATIC at /assets; HTML paths are relative to the app root.
                relative = value.removeprefix("assets/")
                self.assertTrue((STATIC / relative).is_file(), f"Missing static asset: {value}")


if __name__ == "__main__":
    unittest.main(verbosity=2)
