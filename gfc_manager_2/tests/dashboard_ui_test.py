"""Static regression checks for the GFC2 dashboard layout and navigation."""
from pathlib import Path
import re
import unittest

PROJECT = Path(__file__).resolve().parents[1]
STATIC = PROJECT / "backend" / "static"
HTML = (STATIC / "index.html").read_text(encoding="utf-8")
CSS_ENTRY = (STATIC / "styles.css").read_text(encoding="utf-8")
CSS_MODULES = ()
CSS = CSS_ENTRY
APP = (STATIC / "app.js").read_text(encoding="utf-8")


class DashboardUiRegressionTests(unittest.TestCase):
    def test_stylesheet_is_consolidated_and_css_blocks_are_balanced(self):
        self.assertNotRegex(CSS_ENTRY, r'(?m)^\s*@import\b')
        self.assertIn("GFC2 consolidated stylesheet", CSS_ENTRY)
        depth = 0
        for char in CSS_ENTRY:
            if char == "{":
                depth += 1
            elif char == "}":
                depth -= 1
                self.assertGreaterEqual(depth, 0, "CSS closing brace without opening brace")
        self.assertEqual(0, depth, "CSS contains an unclosed block")
        self.assertIn(".customer-workspace", CSS_ENTRY)
        self.assertIn(".contract-workspace", CSS_ENTRY)

    def test_dashboard_sections_and_navigation_exist(self):
        for view in ("dashboard", "customers", "contracts", "settings"):
            self.assertRegex(HTML, rf'data-view="{view}"')
        for element_id in (
            "dashboard-view", "customers-toolbar",
            "customers-card", "contracts-view", "settings-view",
            "cashflowChart", "safetyRatioChart", "self-contract-analysis",
        ):
            self.assertIn(f'id="{element_id}"', HTML)

    def test_workspace_container_ids_are_unique(self):
        self.assertEqual(1, HTML.count('id="customers-card"'))
        self.assertEqual(1, HTML.count('id="contracts-view"'))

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

    def test_navigation_and_cashflow_switchers_use_all_matching_buttons(self):
        # These selectors must use $$ (querySelectorAll), not $ (querySelector).
        self.assertIn('$$(".top-tab[data-view]")', APP)
        self.assertIn('$$("[data-flow]")', APP)
        self.assertIn('const flow=e.target.closest("[data-flow]")', APP)
        self.assertIn('aria-current="page"', HTML)
        self.assertIn('aria-pressed', APP)


    def test_dialogs_have_accessible_names(self):
        for dialog_id, title_id in (
            ("login-dialog", "login-title"),
            ("signup-dialog", "signup-title"),
            ("dashboard-detail-dialog", "dashboard-detail-title"),
            ("contract-edit-dialog", "contract-edit-title"),
            ("customer-dialog", "customer-form-title"),
            ("detail-dialog", "detail-name"),
            ("confirm-dialog", "confirm-title"),
        ):
            self.assertRegex(
                HTML,
                rf'<dialog id="{dialog_id}"[^>]*aria-labelledby="{title_id}"',
            )
            self.assertIn(f'id="{title_id}"', HTML)

    def test_customer_list_has_sort_visibility_order_and_resize_controls(self):
        self.assertIn('id="customer-head"', HTML)
        self.assertIn('id="customer-column-options"', HTML)
        self.assertIn('data-column-move', APP)
        self.assertIn('data-resize-column', APP)
        self.assertIn('gfc2_customer_column_widths', APP)
        self.assertIn('gfc2_customer_column_order', APP)

    def test_contract_form_restores_legacy_required_fields_and_status_behavior(self):
        for field in ("client", "title", "company", "product_group", "start_date", "tp"):
            self.assertRegex(HTML, rf'name="{field}"[^>]*required')
        self.assertIn('id="termination-month-field"', HTML)
        self.assertIn('function updateTerminationField()', APP)
        self.assertIn('afterPaymentMonth', APP)
        self.assertIn('function collectPromotions()', APP)

    def test_customer_detail_uses_single_edit_form_without_summary_cards(self):
        self.assertNotIn('id="customer-profile-summary"', HTML)
        self.assertNotIn('class="custom-fields-card"', HTML)
        self.assertIn('id="panel-consultations"', HTML)
        self.assertIn('id="edit-customer-custom-fields"', HTML)
        self.assertIn('type="submit" form="edit-customer-form" class="button primary" id="save-customer-profile">변경 저장</button>', HTML)
        self.assertNotIn('추가 정보 저장', HTML)
        self.assertIn('.consultation p', CSS)

    def test_customer_create_and_edit_forms_share_one_layout(self):
        self.assertIn('class="form-grid customer-form-grid"', HTML)
        self.assertIn('id="new-customer-custom-fields"', HTML)
        self.assertIn('id="edit-customer-custom-fields"', HTML)
        self.assertIn('renderCustomerCustomFieldInputs', APP)
        self.assertIn('collectCustomerCustomFieldValues', APP)
        self.assertNotIn('<b>*</b>', HTML)

    def test_contract_list_search_and_filters_exist(self):
        for element_id in ("contract-list-search", "contract-type-filter", "contract-status-filter"):
            self.assertIn('id="' + element_id + '"', HTML)
        self.assertIn('function renderContracts()', APP)
        self.assertIn('contract-status-filter', APP)

    def test_contract_list_is_product_first_and_sortable(self):
        self.assertIn('id="contract-head"', HTML)
        self.assertIn('data-contract-sort', APP)
        self.assertIn('contractSortKey', APP)
        self.assertIn('contractSortValue', APP)
        self.assertIn('class="contract-product"', APP)
        self.assertIn('상품명', APP)

    def test_existing_promotion_data_is_normalized_and_preserved(self):
        self.assertIn('function parsePromotionRecords', APP)
        self.assertIn('function promotionPayouts', APP)
        self.assertIn('group.dataset.originalPromo', APP)
        self.assertNotIn('promotion-source', APP)
        self.assertIn('return {...original,name,payouts}', APP)

    def test_dashboard_contract_count_navigates_and_kpi_hint_is_removed(self):
        self.assertRegex(HTML, r'class="dashboard-kpi clickable-kpi contract-count-kpi" data-view="contracts"')
        self.assertNotIn('상세 내역 보기', HTML)

    def test_contract_visual_hierarchy_and_readability(self):
        self.assertIn('.contract-premium', CSS)
        self.assertIn('.contract-status.status-active', CSS)
        self.assertIn('.promotion-group', CSS)

    def test_cashflow_buttons_have_explicit_initial_state(self):
        self.assertIn('data-flow="all" aria-pressed="true"', HTML)
        self.assertIn('data-flow="self" aria-pressed="false"', HTML)

    def test_every_static_id_selector_resolves_in_the_document(self):
        html_ids = set(re.findall(r'\bid="([^"]+)"', HTML))
        selectors = set(re.findall(r'\$\("#([A-Za-z0-9_-]+)"\)', APP))
        self.assertTrue(selectors)
        self.assertEqual(set(), selectors - html_ids, "JavaScript references missing static HTML IDs")

    def test_static_assets_referenced_by_html_exist(self):
        for attr in ("src", "href"):
            for value in re.findall(rf'{attr}="([^"]+)"', HTML):
                if value.startswith(("https://", "http://", "#", "data:", "/gfc2/")):
                    continue
                # Flask mounts STATIC at /assets; HTML paths are relative to the app root.
                relative = value.removeprefix("assets/")
                self.assertTrue((STATIC / relative).is_file(), f"Missing static asset: {value}")

    def test_customer_detail_has_fixed_consultation_shortcut_and_inline_composer(self):
        self.assertLess(HTML.index('data-tab="profile"'), HTML.index('data-tab="consultations"'))
        self.assertLess(HTML.index('data-tab="consultations"'), HTML.index('data-tab="phones"'))
        self.assertNotIn('id="consultation-summary-value"', APP)
        self.assertNotIn('눌러서 바로 입력', APP)
        self.assertIn('메모 추가', HTML)
        self.assertIn('requestAnimationFrame(()=>$("#consultation-form textarea")', APP)

    def test_only_one_delegated_document_click_handler_exists(self):
        self.assertEqual(1, APP.count('document.addEventListener("click"'))
        self.assertIn('function open(id){ const d=$("#"+id); if(!d||d.open)return; d.showModal(); }', APP)

    def test_customer_list_has_inline_count_and_separate_held_view(self):
        self.assertIn('customer-toolbar', HTML)
        self.assertIn('id="customer-count"', HTML)
        self.assertNotIn('class="customer-meta"', HTML)
        self.assertNotIn('검색: 이름·전화번호·이메일', HTML)
        self.assertIn('id="toggle-held-customers"', HTML)
        self.assertNotIn('id="customers-title"', HTML)
        self.assertNotIn('id="customers-description"', HTML)
        self.assertNotIn('customers-title', APP)
        self.assertNotIn('customers-description', APP)
        self.assertNotIn('contract-connection-status', APP)
        self.assertNotIn('archived-contract-count', APP)
        self.assertIn('params.set("view",state.customerView)', APP)
        self.assertIn('state.customerView==="deleted"', APP)
        self.assertNotIn('state.customerView==="held"', APP)
        self.assertIn('data-restore-customer', APP)
        backend = (PROJECT / "backend" / "app.py").read_text(encoding="utf-8")
        self.assertIn('view == "deleted"', backend)
        self.assertIn("deleted_at IS NOT NULL", backend)
        self.assertIn("deleted_at IS NULL", backend)
        self.assertIn('/api/customers/<customer_id>/restore', backend)
        self.assertNotIn("category_filter", backend)
        self.assertNotIn("NOT IN ('보류','거절')", backend)
        self.assertIn("일반 목록에는 잠재·보유뿐 아니라 보류·거절 고객도 모두 포함한다.", backend)

    def test_customer_and_contract_workspaces_share_toolbar_and_card_layout(self):
        self.assertIn('class="content-card customer-workspace"', HTML)
        self.assertIn('class="content-card contract-workspace"', HTML)
        self.assertIn('class="workspace-toolbar customer-toolbar"', HTML)
        self.assertIn('class="workspace-toolbar contract-toolbar"', HTML)
        self.assertIn('class="search-wrap"', HTML)
        self.assertIn('class="filter-select"', HTML)

    def test_contract_list_has_column_visibility_and_order_settings(self):
        self.assertIn('id="contract-column-options"', HTML)
        self.assertIn('data-contract-column', APP)
        self.assertIn('data-contract-column-move', APP)
        self.assertIn('gfc2_contract_hidden_columns', APP)
        self.assertIn('gfc2_contract_column_order', APP)
        self.assertIn('gfc2_contract_column_widths', APP)
        self.assertIn('data-contract-resize-column', APP)

    def test_contract_promotion_editor_does_not_expose_raw_source_json(self):
        self.assertNotIn('원본 형식 데이터도', HTML)
        self.assertNotIn('promotion-source', APP)

    def test_browser_history_assets_and_customer_dialogs_are_resilient(self):
        self.assertIn('<base href="/gfc2/">', HTML)
        self.assertIn('window.addEventListener("popstate"', APP)
        self.assertIn('history.pushState', APP)
        self.assertNotIn('id="user-avatar"', HTML)
        self.assertNotIn('#user-avatar', APP)
        self.assertIn('class="modal customer-form-modal"', HTML)
        self.assertIn('class="modal detail-modal customer-detail-modal"', HTML)
        self.assertIn('form="edit-customer-form"', HTML)
        self.assertIn('.customer-form-scroll', CSS)
        self.assertIn('.customer-detail-scroll', CSS)
        self.assertIn('grid-template-areas:"content delete" "date delete"', CSS)
        self.assertIn('category-prospect', CSS)
        self.assertIn('category-owned', CSS)
        self.assertIn('category-held', CSS)
        self.assertIn('category-rejected', CSS)
        self.assertIn('writing-mode:horizontal-tb', CSS)


    def test_deleted_customer_archive_is_separate_from_all_active_categories(self):
        self.assertIn('id="toggle-held-customers"', HTML)
        self.assertIn('class="archive-icon"', HTML)
        self.assertIn('data-restore-customer', APP)
        self.assertIn('async function restoreCustomerRecord', APP)
        backend = (PROJECT / "backend" / "app.py").read_text(encoding="utf-8")
        self.assertIn('if view == "deleted":', backend)
        self.assertIn('deleted_filter = "c.deleted_at IS NOT NULL"', backend)
        self.assertIn('deleted_filter = "c.deleted_at IS NULL"', backend)
        self.assertNotIn("NOT IN ('보류','거절')", backend)
        self.assertIn('deleted_at=NULL,updated_at=now()', backend)

    def test_contract_column_settings_cover_entry_fields(self):
        for key in ("product_group", "payment_years", "tp", "surrender_value_16",
                    "termination_month", "promotions", "memo", "updated_at", "created_at"):
            self.assertIn('key:"' + key + '"', APP)
        self.assertIn('label:"상품군"', APP)
        self.assertIn('label:"프로모션"', APP)
        self.assertIn('data-contract-column', APP)

    def test_selected_row_count_limits_visible_height_and_scrolls_remaining_rows(self):
        self.assertIn('height:auto;max-height:none;overflow:visible', CSS)
        self.assertNotIn('height:calc(100dvh - 188px)', CSS)
        self.assertIn('.customer-workspace .table-wrap,.contract-workspace .table-wrap', CSS)
        self.assertIn('overflow-x:auto;overflow-y:auto', CSS)
        self.assertIn('.customer-workspace .mobile-list,.contract-workspace .mobile-list', CSS)
        self.assertIn('overflow-y:auto;overflow-x:hidden', CSS)
        self.assertIn('function applyRowLimit(container,selector,limit)', APP)
        self.assertIn('if(items.length<=rowLimit)return;', APP)
        self.assertIn('if(height>=120)container.style.height=height+"px";', APP)
        self.assertIn('container.style.removeProperty("height")', APP)
        self.assertIn('overscroll-behavior:contain', CSS)
        self.assertNotIn('container.style.overflowY=', APP)
        self.assertIn('applyRowLimit($("#contract-list-wrap")', APP)
        self.assertIn('applyRowLimit($("#customer-list-wrap")', APP)
        self.assertIn('const pageRows=rows;', APP)
        self.assertIn('const pageRows=sorted;', APP)
        self.assertIn('overflow-x:auto;overflow-y:auto', CSS)
        self.assertNotIn('overflow-x:auto;overflow-y:hidden', CSS)
        self.assertIn('grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)', CSS)
        self.assertIn('.customer-detail-modal[open],.customer-form-modal[open]', CSS)
        self.assertIn('display:flex;flex-direction:column;min-height:0', CSS)

    def test_customer_memo_sort_uses_memo_date_and_default_is_recent_update(self):
        self.assertIn('customerSortKey:"updated_at", customerSortOrder:"desc"', APP)
        self.assertIn('key:"consultation_summary",label:"메모",get:c=>c.latest_consulted_at||""', APP)

    def test_contract_and_customer_archive_controls_are_icon_only(self):
        self.assertIn('id="toggle-contract-archive" aria-label="보관함"', HTML)
        self.assertIn('id="toggle-held-customers" type="button" aria-label="삭제된 고객 보관함"', HTML)
        self.assertIn('data-restore-contract', APP)
        self.assertIn('icon-only-action', APP)
        self.assertIn('label:"계약"', APP)



    def test_row_limit_does_not_collapse_lists_rendered_inside_hidden_views(self):
        self.assertIn('if(!container.getClientRects().length)return;', APP)
        self.assertIn('requestAnimationFrame(()=>{', APP)
        self.assertIn('applyRowLimit($("#customer-list-wrap")', APP)
        self.assertIn('applyRowLimit($("#mobile-rows")', APP)

    def test_initial_customer_view_clears_restored_search_and_filters(self):
        self.assertIn('$("#search").value="";', APP)
        self.assertIn('$("#customer-category-filter").selectedIndex=0;', APP)
        self.assertIn('$("#customer-source-filter").selectedIndex=0;', APP)
        self.assertIn('state.customerView="active";', APP)
        self.assertIn('state.customers=(state.customerView==="active"&&!q?(activeAll.customers||[]):(result.customers||[]));', APP)

    def test_primary_views_share_full_content_width(self):
        for selector in ("#dashboard-view", "#customers-card", "#contracts-view"):
            self.assertIn(selector, CSS)
        self.assertIn("#dashboard-view,#customers-card,#contracts-view{", CSS)

if __name__ == "__main__":
    unittest.main(verbosity=2)


    def test_customer_form_restores_original_consent_and_initial_memo_fields(self):
        for field in ("consent_essential", "consent_marketing"):
            self.assertIn(f'name="{field}"', HTML)
            self.assertIn(field, APP)
        self.assertIn('name="initial_memo"', HTML)
        self.assertIn('"/consultations"', APP)
        backend = (PROJECT / "backend" / "app.py").read_text(encoding="utf-8")
        self.assertIn("consent_essential", backend)
        self.assertIn("consent_marketing", backend)
        migration = PROJECT / "db" / "migrations" / "006_customer_consent_flags.sql"
        self.assertTrue(migration.is_file())
        self.assertIn("ADD COLUMN IF NOT EXISTS consent_essential", migration.read_text(encoding="utf-8"))

    def test_desktop_views_have_inset_width_and_resizers_are_visible(self):
        self.assertIn("width:min(calc(100% - 72px),1440px)", CSS)
        self.assertIn(".column-resizer::after", CSS)
        self.assertIn("cursor:col-resize", CSS)
        self.assertIn("data-resize-column", APP)
        self.assertIn("data-contract-resize-column", APP)

    def test_customer_list_exposes_both_original_consent_flags(self):
        self.assertIn('key:"consent_essential"', APP)
        self.assertIn('key:"consent_marketing"', APP)
        self.assertIn('data-customer-consent', APP)
        backend = (PROJECT / "backend" / "app.py").read_text(encoding="utf-8")
        self.assertIn("consent_essential,c.consent_marketing", backend)
