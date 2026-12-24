<?php
use PHPUnit\Framework\TestCase;

foreach (['handler_source', 'output_source', 'add_handler', 'add_output', 'setup_base_ajax_page', 'setup_base_page', 'handler_runs_after_halt', 'add_module_to_all_pages'] as $f) {
    if (!function_exists($f)) { eval("function $f(...\$a) { \$GLOBALS['setup_calls'][] = ['$f', \$a]; }"); }
}

final class SetupTest extends TestCase {
    /** Cypht's config builder requires setup.php inside its own loop; a stray variable broke asset copying once. */
    public function testSetupLeavesCallerVariablesAlone(): void {
        $mod = 'sentinel'; $page = 'sentinel'; $handler = 'sentinel';
        $GLOBALS['setup_calls'] = [];
        $r = require __DIR__ . '/../../modules/api_json/setup.php';
        $this->assertSame(['sentinel', 'sentinel', 'sentinel'], [$mod, $page, $handler]);
        $this->assertSame(['allowed_pages', 'allowed_output', 'allowed_post'], array_keys($r));
    }

    public function testEveryAjaxPageIsGuardedFirst(): void {
        $GLOBALS['setup_calls'] = [];
        $r = require __DIR__ . '/../../modules/api_json/setup.php';
        foreach ($r['allowed_pages'] as $page) {
            if (strpos($page, 'ajax_') !== 0) { continue; }
            $guard = array_filter($GLOBALS['setup_calls'], fn ($c) => $c[0] === 'add_handler' && $c[1][0] === $page && $c[1][1] === 'modern_guard');
            $this->assertCount(1, $guard, "$page has the guard");
            $g = array_values($guard)[0][1];
            $this->assertSame(['login', 'after'], [$g[4] ?? null, $g[5] ?? null], "$page: guard runs right after login");
        }
    }

    /** The slow, read-only previews request closes the session before its handler, and holds no cache save. */
    public function testPreviewsClosesSessionBeforeItsHandler(): void {
        $GLOBALS['setup_calls'] = [];
        require __DIR__ . '/../../modules/api_json/setup.php';
        $chain = array_map(fn ($c) => $c[1][1], array_values(array_filter($GLOBALS['setup_calls'], fn ($c) => $c[0] === 'add_handler' && $c[1][0] === 'ajax_modern_previews')));
        $this->assertSame(['modern_guard', 'load_imap_servers_from_config', 'imap_oauth2_token_check', 'close_session_early', 'modern_previews'], array_values($chain));
        $this->assertNotContains('save_imap_cache', $chain);
    }

    /** Read-only pages release the session lock before the IMAP work; writers keep the late close. */
    public function testSessionClosesBeforeImapWorkOnReadOnlyPages(): void {
        $GLOBALS['setup_calls'] = [];
        require __DIR__ . '/../../modules/api_json/setup.php';
        $order = function ($page): array {
            return array_values(array_map(fn ($c) => $c[1][1], array_filter(
                $GLOBALS['setup_calls'], fn ($c) => $c[0] === 'add_handler' && $c[1][0] === $page
            )));
        };
        foreach ([
            'ajax_modern_list' => 'modern_list_page',
            'ajax_modern_message' => 'imap_message_content',
            'ajax_modern_images' => 'imap_message_content',
            'ajax_modern_search' => 'modern_search',
            'ajax_modern_part' => 'modern_part',
        ] as $page => $handler) {
            $h = $order($page);
            $this->assertContains('close_session_early', $h, "$page closes the session");
            $this->assertGreaterThan(array_search('imap_oauth2_token_check', $h, true), array_search('close_session_early', $h, true), "$page: close after the token check");
            $this->assertLessThan(array_search($handler, $h, true), array_search('close_session_early', $h, true), "$page: close before $handler");
        }
        $this->assertNotContains('save_imap_servers', $order('ajax_modern_message'), 'message page dropped save_imap_servers');
        foreach (['ajax_modern_flag' => 'modern_flag', 'ajax_modern_move' => 'modern_move'] as $page => $handler) {
            $h = $order($page);
            $this->assertGreaterThan(array_search($handler, $h, true), array_search('close_session_early', $h, true), "$page: close still after $handler");
        }
    }
}
