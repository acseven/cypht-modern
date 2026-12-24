<?php
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../modules/api_json/functions.php';

/** ajax_modern_folders and ajax_modern_folder: argument shapes, output allow-list, role bookkeeping. */
final class FoldersTest extends TestCase {
    private const H = '494e424f58';   // INBOX
    private function ok(array $p, string $page = 'ajax_modern_folder'): bool { return modern_valid_args($p, $page); }
    private function act(string $a, array $more = []): array { return ['modern_action' => $a, 'imap_server_id' => 'imap1'] + $more; }

    public function testListTakesOnlyAnAccount(): void {
        $this->assertTrue($this->ok(['imap_server_id' => 'imap1'], 'ajax_modern_folders'));
        foreach ([null, '', 'a b', '../x', str_repeat('a', 65), ['x']] as $v) {
            $this->assertFalse($this->ok(['imap_server_id' => $v], 'ajax_modern_folders'), json_encode($v));
        }
        $this->assertFalse($this->ok([], 'ajax_modern_folders'));
    }

    public function testGoodShapes(): void {
        $this->assertTrue($this->ok($this->act('create', ['modern_name' => 'New'])));
        $this->assertTrue($this->ok($this->act('create', ['modern_name' => 'New', 'modern_parent' => self::H])));
        $this->assertTrue($this->ok($this->act('rename', ['folder' => self::H, 'modern_name' => 'X'])));
        $this->assertTrue($this->ok($this->act('delete', ['folder' => self::H])));
        foreach (modern_special_roles() as $r) {
            $this->assertTrue($this->ok($this->act('special', ['folder' => self::H, 'modern_role' => $r])), $r);
            $this->assertTrue($this->ok($this->act('unspecial', ['modern_role' => $r])), $r);
        }
        $this->assertTrue($this->ok($this->act('detect')));
        $this->assertTrue($this->ok($this->act('subscribe', ['folder' => self::H])));
        $this->assertTrue($this->ok($this->act('unsubscribe', ['folder' => self::H])));
    }

    public function testBadActionAndAccount(): void {
        foreach ([null, '', 'SUBSCRIBE', 'move', ['subscribe']] as $a) { $this->assertFalse($this->ok(['modern_action' => $a, 'imap_server_id' => 'imap1', 'folder' => self::H]), json_encode($a)); }
        foreach (['x', 'list', 'special '] as $a) { $this->assertFalse($this->ok($this->act($a, ['folder' => self::H])), "unknown action $a"); }
        $this->assertFalse($this->ok($this->act('rename', ['modern_name' => 'x'])), 'rename needs a folder');
        $this->assertFalse($this->ok($this->act('delete')), 'delete needs a folder');
        foreach (['create' => [], 'rename' => ['folder' => self::H]] as $a => $more) {
            $this->assertTrue($this->ok($this->act($a, $more + ['modern_name' => str_repeat('a', 200)])), "$a 200 chars");
            $this->assertFalse($this->ok($this->act($a, $more + ['modern_name' => str_repeat('a', 201)])), "$a 201 chars");
            $this->assertFalse($this->ok($this->act($a, $more + ['modern_name' => ['x']])), "$a array name");
        }
        foreach ([null, '', 'a b', '../x'] as $s) { $this->assertFalse($this->ok(['imap_server_id' => $s] + $this->act('subscribe', ['folder' => self::H])), json_encode($s)); }
    }

    public function testRoleIsFromTheFixedList(): void {
        foreach (['drafts', 'Sent', 'flagged', 'all', '', ['sent'], 'sent;x'] as $r) {
            $this->assertFalse($this->ok($this->act('special', ['folder' => self::H, 'modern_role' => $r])), 'special ' . json_encode($r));
            $this->assertFalse($this->ok($this->act('unspecial', ['modern_role' => $r])), 'unspecial ' . json_encode($r));
        }
    }

    public function testEachNewActionNeedsItsFieldsAndNothingElse(): void {
        $this->assertFalse($this->ok($this->act('special', ['folder' => self::H])), 'special needs a role');
        $this->assertFalse($this->ok($this->act('special', ['modern_role' => 'sent'])), 'special needs a folder');
        $this->assertFalse($this->ok($this->act('unspecial')), 'unspecial needs a role');
        $this->assertFalse($this->ok($this->act('unspecial', ['modern_role' => 'sent', 'folder' => self::H])), 'unspecial takes no folder');
        $this->assertFalse($this->ok($this->act('detect', ['folder' => self::H])), 'detect takes no folder');
        $this->assertFalse($this->ok($this->act('detect', ['modern_role' => 'sent'])), 'detect takes no role');
        foreach (['subscribe', 'unsubscribe'] as $a) {
            $this->assertFalse($this->ok($this->act($a)), "$a needs a folder");
            $this->assertFalse($this->ok($this->act($a, ['folder' => self::H, 'modern_role' => 'sent'])), "$a takes no role");
        }
        foreach (['special', 'unspecial', 'detect', 'subscribe', 'unsubscribe'] as $a) {
            $base = ['folder' => self::H, 'modern_role' => 'sent'];
            $base = $a === 'detect' ? [] : ($a === 'unspecial' ? ['modern_role' => 'sent'] : ($a === 'special' ? $base : ['folder' => self::H]));
            $this->assertTrue($this->ok($this->act($a, $base)), "$a base");
            $this->assertFalse($this->ok($this->act($a, $base + ['modern_name' => 'x'])), "$a takes no name");
            $this->assertFalse($this->ok($this->act($a, $base + ['modern_parent' => self::H])), "$a takes no parent");
        }
    }

    public function testFolderIsHexAndOldActionsTakeNoRole(): void {
        foreach (['', '494', 'zz', "494e\x00", ['49'], str_repeat('aa', 1001)] as $f) {
            foreach (['special', 'subscribe', 'unsubscribe', 'rename', 'delete'] as $a) {
                $p = $this->act($a, ['folder' => $f, 'modern_name' => 'x'] + ($a === 'special' ? ['modern_role' => 'sent'] : []));
                if (!in_array($a, ['rename'], true)) { unset($p['modern_name']); }
                $this->assertFalse($this->ok($p), "$a folder " . json_encode($f));
            }
        }
        foreach (['create', 'rename', 'delete'] as $a) {
            $p = $this->act($a, ['folder' => self::H, 'modern_name' => 'x', 'modern_role' => 'sent']);
            $this->assertFalse($this->ok($p), "$a takes no role");
        }
    }

    public function testSubscribeRefusesNamesThatCouldBreakOutOfTheQuotes(): void {
        foreach (['a"b', 'a\\b', "a\r\nb", "a\x00b", "a\x7fb", "\xff\xfe"] as $name) {
            foreach (['subscribe', 'unsubscribe'] as $a) {
                $this->assertFalse($this->ok($this->act($a, ['folder' => bin2hex($name)])), "$a " . json_encode($name));
            }
        }
        foreach (['Archive/2024', 'Projects/Phase 3', "Entw\u{fc}rfe", "INBOX.Sub folder"] as $name) {
            $this->assertTrue($this->ok($this->act('subscribe', ['folder' => bin2hex($name)])), $name);
        }
        $this->assertFalse(modern_mailbox_name_ok(''));
        $this->assertFalse(modern_mailbox_name_ok(str_repeat('a', 1001)));
        $this->assertFalse(modern_mailbox_name_ok(['x']));
    }

    public function testRowsAreAnAllowListAndCarryNoServerData(): void {
        $list = [
            'INBOX' => ['name' => 'INBOX', 'basename' => 'INBOX', 'parent' => '', 'delim' => '/', 'noselect' => false, 'pass' => 'secret', 'imap_connect_details' => ['x'], 'realname' => 'INBOX', 'namespace' => 'ns'],
            'Projects' => ['name' => 'Projects', 'basename' => 'Projects', 'parent' => '', 'delim' => '/', 'noselect' => true],
            'Projects/Phase 3' => ['name' => 'Projects/Phase 3', 'basename' => 'Phase 3', 'parent' => 'Projects', 'delim' => '/', 'noselect' => false],
            'Sent' => ['name' => 'Sent', 'basename' => 'Sent', 'parent' => '', 'delim' => '/'],
            'junk' => 'not an array',
        ];
        $rows = modern_folder_rows($list, ['INBOX' => true, 'Sent' => true], ['Sent' => 'sent', 'Projects' => 'flagged'], ['Projects/Phase 3' => true]);
        $this->assertCount(4, $rows);
        foreach ($rows as $r) {
            $this->assertSame(['hex', 'name', 'parent_hex', 'delim', 'noselect', 'subscribed', 'special', 'sieve_used'], array_keys($r));
            $this->assertIsBool($r['subscribed']); $this->assertIsBool($r['noselect']); $this->assertIsBool($r['sieve_used']);
        }
        $this->assertStringNotContainsString('secret', json_encode($rows));
        [$inbox, $proj, $phase, $sent] = $rows;
        $this->assertSame([bin2hex('INBOX'), 'INBOX', null, true, null], [$inbox['hex'], $inbox['name'], $inbox['parent_hex'], $inbox['subscribed'], $inbox['special']]);
        $this->assertTrue($proj['noselect']); $this->assertFalse($proj['subscribed']); $this->assertNull($proj['special'], 'only the five roles are shown');
        $this->assertSame([bin2hex('Projects'), 'Phase 3', true], [$phase['parent_hex'], $phase['name'], $phase['sieve_used']]);
        $this->assertSame('sent', $sent['special']);
    }

    public function testOnlySubscribedKeepsInboxSubscribedAndTheirParents(): void {
        $list = ['INBOX' => ['name' => 'INBOX', 'delim' => '/'], 'A' => ['name' => 'A', 'delim' => '/'], 'A/B' => ['name' => 'A/B', 'delim' => '/'],
            'Ab' => ['name' => 'Ab', 'delim' => '/'], 'C' => ['name' => 'C', 'delim' => '/']];
        $this->assertSame(['INBOX', 'A', 'A/B'], array_keys(modern_only_subscribed($list, ['A/B' => ['name' => 'A/B']])));
        $this->assertSame(['INBOX', 'C'], array_keys(modern_only_subscribed($list, ['C' => ['name' => 'C']])));
        $this->assertSame(['INBOX'], array_keys(modern_only_subscribed($list, [])));
    }

    public function testALongFolderNameIsCutInTheRow(): void {
        $rows = modern_folder_rows(['L' => ['name' => 'L', 'basename' => str_repeat('a', 500), 'parent' => '', 'delim' => '/']], [], [], []);
        $this->assertLessThanOrEqual(200, strlen($rows[0]['name']));
    }

    public function testRolesFollowARenameOrDelete(): void {
        $e = ['sent' => 'Sent', 'draft' => 'Work/Drafts', 'trash' => 'Work', 'archive' => '', 'junk' => 'Workshop', 'imap_user' => 'u', 'imap_server' => 's'];
        $r = modern_special_move($e, 'Work', 'Job', '/');
        $this->assertSame(['Sent', 'Job/Drafts', 'Job', '', 'Workshop'], [$r['sent'], $r['draft'], $r['trash'], $r['archive'], $r['junk']], 'subtree moves, a name that only starts the same does not');
        $this->assertSame('u', $r['imap_user']);
        $d = modern_special_move($e, 'Work', null, '/');
        $this->assertSame(['Sent', '', '', '', 'Workshop'], [$d['sent'], $d['draft'], $d['trash'], $d['archive'], $d['junk']]);
        $this->assertSame($e, modern_special_move($e, 'Nothing', null, '/'));
        $this->assertSame('', modern_special_move(['sent' => 'A.B'], 'A', null, '.')['sent']);
        $this->assertSame('A.B', modern_special_move(['sent' => 'A.B'], 'A', null, '')['sent'], 'no delimiter: no subtree');
        $this->assertSame([], array_diff_key(modern_special_move([], 'A', 'B', '/'), []), 'a missing entry is not an error');
    }

    public function testErrorCodesAreAFixedList(): void {
        foreach (['bad_name', 'exists', 'inbox', 'into_itself', 'account_unavailable', 'not_found', 'sieve_used', 'sieve_unavailable'] as $c) { $this->assertSame($c, modern_folder_error($c)); }
        foreach ([null, 'imap.example.test: login failed', ['x'], 'pass=secret'] as $c) { $this->assertSame('unavailable', modern_folder_error($c)); }
    }

    public function testOnlySubscribedIsABooleanSetting(): void {
        $this->assertSame(['only_subscribed_folders' => true], modern_parse_settings('{"only_subscribed_folders":true}'));
        $this->assertSame(['only_subscribed_folders' => false], modern_parse_settings('{"only_subscribed_folders":false}'));
        foreach (['1', '"true"', '0', 'null', '[]', '{}'] as $v) { $this->assertNull(modern_parse_settings('{"only_subscribed_folders":' . $v . '}'), $v); }
        $this->assertNull(modern_parse_settings('{"only_subscribed_folders":true,"other":1}'));
    }

    public function testSpecialChangesOnlyTheOneRole(): void {
        $other = ['draft' => 'D', 'imap_user' => 'u', 'x' => 1];
        $all = ['a' => ['sent' => 'S', 'draft' => '', 'trash' => '', 'archive' => '', 'junk' => ''], 'b' => $other];
        $new = modern_special_apply($all, 'a', function ($e) { $e['draft'] = 'Dr'; return $e; });
        $this->assertSame(['draft'], array_keys(array_diff_assoc($new['a'], $all['a'])));
        $this->assertSame($all['b'], $new['b']);
        $this->assertSame(array_keys($all['a']), array_keys($new['a']), 'no imap_user or imap_server added');
        $this->assertNull(modern_special_apply($all, 'a', fn ($e) => $e), 'no change, no write');
        $fresh = modern_special_apply([], 'z', function ($e) { $e['junk'] = 'J'; return $e; });
        $this->assertSame(['sent' => '', 'draft' => '', 'trash' => '', 'archive' => '', 'junk' => 'J'], $fresh['z']);
        $this->assertNotNull(modern_special_apply([], 'z', fn ($e) => $e), 'an absent entry is created');
    }

    public function testDeleteIsBlockedByTheFolderItsChildrenOrAnUnreadableSieve(): void {
        $this->assertSame('sieve_unavailable', modern_delete_blocked(null, 'P', '/'));
        $this->assertSame('sieve_used', modern_delete_blocked(['P'], 'P', '/'));
        $this->assertSame('sieve_used', modern_delete_blocked(['P/C'], 'P', '/'));
        $this->assertNull(modern_delete_blocked(['Px', 'Q/P'], 'P', '/'));
        $this->assertNull(modern_delete_blocked([], 'P', '/'));
        $this->assertSame('sieve_used', modern_delete_blocked(['P/C'], 'P', '/'));
        $this->assertNull(modern_delete_blocked(['P/C'], 'P', ''), 'no delimiter, no children');
    }

    public function testSieveReadFailureReadsAsUnavailable(): void {
        if (!function_exists('get_sieve_linked_mailbox')) {
            eval('function get_sieve_linked_mailbox($a, $m) { if ($GLOBALS["sieve_mode"] === "throw") { throw new Exception("down"); } return $GLOBALS["sieve_mode"]; }');
        }
        $mod = new class {
            public $user_config;
            public function __construct() { $this->user_config = new class { public function get($k, $d = null) { return $k === 'imap_servers' ? ['s1' => ['sieve_config_host' => 'h']] : true; } }; }
            public function module_is_supported($n) { return true; }
        };
        $GLOBALS['sieve_mode'] = 'throw';
        $this->assertNull(modern_sieve_linked($mod, 's1'));
        $GLOBALS['sieve_mode'] = ['P/C'];
        $this->assertSame(['P/C'], modern_sieve_linked($mod, 's1'));
        $GLOBALS['sieve_mode'] = 'garbage';
        $this->assertNull(modern_sieve_linked($mod, 's1'));
    }

    public function testNamesWithAQuoteOrBackslashAreRefused(): void {
        $this->assertTrue(modern_folder_name_ok('Fine', '/'));
        foreach (['a"b', 'a\\b'] as $n) { $this->assertFalse(modern_folder_name_ok($n, '/'), $n); }
    }

    public function testASettingStoredAsOneIsOn(): void {
        foreach (['1', true, 1] as $v) { $this->assertTrue(modern_setting_on($v), json_encode($v)); }
        foreach (['', '0', 0, false, null] as $v) { $this->assertFalse(modern_setting_on($v), json_encode($v)); }
    }
}
