<?php
use PHPUnit\Framework\TestCase;

/** "Save now" (ajax_modern_save) and the unsaved flag. */
final class SaveTest extends TestCase {
    public function testArgsAcceptOnlyAPasswordString(): void {
        $this->assertTrue(modern_valid_args(['modern_pass' => 'x'], 'ajax_modern_save'));
        $this->assertTrue(modern_valid_args(['modern_pass' => str_repeat('a', 1000)], 'ajax_modern_save'));
        $this->assertTrue(modern_valid_args(['modern_pass' => 'x', 'modern_force' => '1'], 'ajax_modern_save'));
        $bad = [[], ['modern_pass' => ''], ['modern_pass' => str_repeat('a', 1001)], ['modern_pass' => ['x']], ['modern_pass' => 5],
                ['modern_pass' => 'x', 'modern_force' => '0'], ['modern_pass' => 'x', 'modern_force' => 'yes'], ['modern_pass' => 'x', 'modern_force' => ['1']]];
        foreach ($bad as $b) { $this->assertFalse(modern_valid_args($b, 'ajax_modern_save'), json_encode($b)); }
    }

    public function testLoadFlagIsOneAndNeverWithForce(): void {
        $this->assertTrue(modern_valid_args(['modern_pass' => 'x', 'modern_load' => '1'], 'ajax_modern_save'));
        foreach ([['modern_load' => '1'], ['modern_pass' => 'x', 'modern_load' => '0'], ['modern_pass' => 'x', 'modern_load' => ['1']],
                  ['modern_pass' => 'x', 'modern_load' => '1', 'modern_force' => '1']] as $b) {
            $this->assertFalse(modern_valid_args($b, 'ajax_modern_save'), json_encode($b));
        }
    }

    public function testAbsentAndEmptyRowAreTheSameKnownVersion(): void {
        $this->assertSame(modern_row_tag(null), modern_row_tag(''));
        $this->assertNotSame(modern_row_tag(''), modern_row_tag('row'));
        $this->assertFalse(modern_save_conflict(modern_row_tag(null), ''));
        $this->assertFalse(modern_save_conflict(modern_row_tag(''), null));
        $this->assertTrue(modern_save_conflict(modern_row_tag(null), 'row'), 'another session saved first');
    }

    public function testResultHasOnlyOkOrAKnownError(): void {
        $this->assertSame(['ok' => true], modern_save_result());
        foreach (['wrong_password', 'locked', 'storage', 'conflict', 'recover'] as $c) { $this->assertSame(['ok' => false, 'error' => $c], modern_save_result($c)); }
        // Anything else (a DB message, the password) can never reach the response.
        $this->assertSame(['ok' => false, 'error' => 'storage'], modern_save_result('SQLSTATE[HY000] secret-pass'));
    }

    public function testUnsavedFlagComesFromTheChangedList(): void {
        $this->assertFalse(modern_is_unsaved([]));
        $this->assertFalse(modern_is_unsaved(null));
        $this->assertTrue(modern_is_unsaved(['Identity added']));
    }

    public function testReadBackRefusesEmptyUnchangedAndUnreadableRows(): void {
        $ok = fn ($row) => ['a' => 1];
        $this->assertTrue(modern_save_verify('old', 'new', $ok));
        $this->assertTrue(modern_save_verify(null, 'new', $ok));
        $this->assertTrue(modern_save_verify('', 'new', $ok));                 // first save of a 0-byte row
        $this->assertFalse(modern_save_verify('old', '', $ok), 'empty row');
        $this->assertFalse(modern_save_verify('old', "  \n", $ok), 'blank row');
        $this->assertFalse(modern_save_verify('old', null, $ok), 'no row');
        $this->assertFalse(modern_save_verify('old', 'old', $ok), 'unchanged: the write did not happen');
        $this->assertFalse(modern_save_verify('old', 'new', fn ($r) => false), 'does not decrypt with the password');
    }

    public function testVersionTagConflict(): void {
        $tag = modern_row_tag('row-1');
        $this->assertFalse(modern_save_conflict($tag, 'row-1'));
        $this->assertTrue(modern_save_conflict($tag, 'row-2'), 'another session saved');
        $this->assertTrue(modern_save_conflict($tag, null), 'row gone');
        $this->assertFalse(modern_save_conflict(null, 'row-2'), 'no tag known: no check possible');
        $this->assertFalse(modern_save_conflict('', 'row-2'));
    }

    public function testPageSetup(): void {
        $GLOBALS['setup_calls'] = [];
        $r = require __DIR__ . '/../../modules/api_json/setup.php';
        $this->assertContains('ajax_modern_save', $r['allowed_pages']);
        $this->assertArrayHasKey('modern_load', $r['allowed_post']);
        $baseline = array_values(array_filter($GLOBALS['setup_calls'], fn ($c) => $c[0] === 'add_module_to_all_pages' && $c[1][1] === 'modern_save_baseline'));
        $this->assertSame([['handler', 'modern_save_baseline', true, 'api_json', 'load_user_data', 'after']], array_column($baseline, 1));
        $this->assertArrayHasKey('modern_pass', $r['allowed_post']);
        $names = [];
        foreach ($GLOBALS['setup_calls'] as $c) { if ($c[0] === 'add_handler' && $c[1][0] === 'ajax_modern_save') { $names[] = $c[1][1]; } }
        // The guard runs first; the save runs before the session closes (it clears the unsaved list in the session).
        $this->assertSame(['modern_guard', 'modern_save', 'close_session_early'], $names);
        $this->assertNotContains('save_user_data', $names);   // it also runs after a halt
    }

    public function testSaveRefusedWhenStoredRowDoesNotOpen(): void {
        $open = fn ($r) => ['a' => 1];
        $shut = fn ($r) => false;                       // row encrypted with another password
        $this->assertFalse(modern_save_blocked('row', $open, false));
        $this->assertFalse(modern_save_blocked(null, $shut, false), 'no row: nothing to lose');
        $this->assertFalse(modern_save_blocked('  ', $shut, false), 'blank row: nothing to lose');
        $this->assertTrue(modern_save_blocked('row', $shut, false), 'unreadable row is never overwritten');
        $this->assertTrue(modern_save_blocked('row', $open, true), 'Cypht offers Recover Settings');
    }

    public function testCyphtsSavePageForgetsTheTag(): void {
        // The handler runs on every request to ?page=save (GET, wrong-password POST, good save) and has no condition.
        $session = new class { public $d = ['modern_row_tag' => 'abc']; public function set($k, $v) { $this->d[$k] = $v; } };
        modern_forget_row_tag($session);
        $this->assertNull($session->d['modern_row_tag']);
        $this->assertFalse(modern_save_conflict($session->d['modern_row_tag'], 'any other row'), 'no tag: no conflict check');
    }

    public function testCyphtsSavePageHandlerIsRegistered(): void {
        $GLOBALS['setup_calls'] = [];
        require __DIR__ . '/../../modules/api_json/setup.php';
        $h = array_values(array_filter($GLOBALS['setup_calls'], fn ($c) => $c[0] === 'add_handler' && $c[1][0] === 'save' && $c[1][1] === 'modern_save_tag'));
        $this->assertCount(1, $h);
        $this->assertSame(['process_save_form', 'after'], [$h[0][1][4], $h[0][1][5]]);
        $pages = array_map(fn ($c) => $c[1][0], array_filter($GLOBALS['setup_calls'], fn ($c) => $c[0] === 'add_handler' && $c[1][1] === 'modern_save_tag'));
        $this->assertEqualsCanonicalizing(['save', 'change_password', 'recover_settings'], $pages, 'every Cypht page that rewrites the stored row');
    }
}
