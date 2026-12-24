<?php

declare(strict_types=1);

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../modules/api_json/functions.php';

final class FunctionsTest extends TestCase
{
    private static function fixture(string $name): array
    {
        return json_decode(file_get_contents(__DIR__ . '/../fixtures/' . $name), true, 512, JSON_THROW_ON_ERROR);
    }

    /* ---------- strings and headers ---------- */

    public function testStrRejectsNonScalars(): void
    {
        $this->assertSame('', modern_str(['a']));
        $this->assertSame('', modern_str(null));
        $this->assertSame('', modern_str(new stdClass()));
    }

    public function testStrRepairsInvalidUtf8AndStripsControlChars(): void
    {
        $s = modern_str("ok\xC3\x28bad\x00\x07end");
        $this->assertTrue(mb_check_encoding($s, 'UTF-8'));
        $this->assertStringNotContainsString("\x00", $s);
        $this->assertStringNotContainsString("\x07", $s);
        $this->assertStringStartsWith('ok', $s);
    }

    public function testStrTruncates(): void
    {
        $this->assertSame(5, mb_strlen(modern_str(str_repeat('é', 50), 5)));
    }

    public function testDecodeEncodedWordsAndTrim(): void
    {
        $this->assertSame('Assunto com acentos ção', modern_decode_header(' =?utf-8?q?Assunto_com_acentos_=C3=A7=C3=A3o?= '));
        $this->assertSame('Olá', modern_decode_header('=?ISO-8859-1?Q?Ol=E1?='));
        $this->assertSame('plain', modern_decode_header('  plain '));
    }

    /* ---------- addresses ---------- */

    public static function addresses(): array
    {
        return [
            'name and angle' => ['Maya Chen <maya@work.lab.test>', 'Maya Chen', 'maya@work.lab.test'],
            'quoted name' => ['"Chen, Maya" <MAYA@WORK.lab.test>', 'Chen, Maya', 'maya@work.lab.test'],
            'bare address' => [' a@b.example ', '', 'a@b.example'],
            'encoded name' => ['=?utf-8?q?Jo=C3=A3o?= <j@x.example>', 'João', 'j@x.example'],
            'invalid address kept as name only' => ['Undisclosed recipients:;', 'Undisclosed recipients:;', ''],
            'empty' => ['', '', ''],
            'script in name stays text' => ['<script>x</script> <e@x.example>', '<script>x</script>', 'e@x.example'],
        ];
    }

    #[DataProvider('addresses')]
    public function testParseAddress(string $raw, string $name, string $email): void
    {
        $this->assertSame(['name' => $name, 'email' => $email], modern_parse_address($raw));
    }

    public function testAddressListRespectsQuotedCommasAndLimit(): void
    {
        $list = modern_parse_address_list('"Chen, Maya" <m@x.example>, b@x.example, , C <c@x.example>');
        $this->assertSame(['m@x.example', 'b@x.example', 'c@x.example'], array_column($list, 'email'));
        $many = implode(',', array_map(fn ($i) => "u$i@x.example", range(1, 200)));
        $this->assertCount(50, modern_parse_address_list($many));
    }

    /* ---------- flags and dates ---------- */

    public static function flagCases(): array
    {
        return [
            'none' => ['', true, false, false],
            'seen' => ['\\Seen', false, false, false],
            'cypht concatenated' => ['\\Flagged\\Seen', false, true, false],
            'spaced' => ['\\Seen \\Answered', false, false, true],
            'array' => [['\\Seen', '\\Flagged'], false, true, false],
            'not a prefix match' => ['\\Seenish', true, false, false],
            'case insensitive' => ['\\seen', false, false, false],
            'keyword joined after seen' => ['\\Seen$NotJunk', false, false, false],
        ];
    }

    #[DataProvider('flagCases')]
    public function testFlags($raw, bool $unread, bool $flagged, bool $answered): void
    {
        $f = modern_flags($raw);
        $this->assertSame($unread, $f['unread']);
        $this->assertSame($flagged, $f['flagged']);
        $this->assertSame($answered, $f['answered']);
    }

    public function testFlagRowsKeepWholeFlagString(): void
    {
        $rows = ['* 3 FETCH (UID 12 FLAGS (\\Seen urgent $label1))', '* 4 FETCH (UID 13 FLAGS ())'];
        $this->assertSame([12 => '\\Seen urgent $label1', 13 => ''], modern_parse_flag_rows($rows, true));
        $this->assertSame([12 => ['urgent', '$label1'], 13 => []], modern_parse_flag_rows($rows));
        $spoof = [['*', '5', 'FETCH', '(', 'UID', '20', 'FLAGS', '(', ')', 'PREVIEW', 'UID 12 FLAGS (\\Seen)', ')']];
        $this->assertSame([20 => ''], modern_parse_flag_rows($spoof, true));
    }

    public function testKeywordsSkipMailFlagBits(): void
    {
        $this->assertSame(['urgent'], modern_keywords('$MailFlagBit0 $MailFlagBit1 $MailFlagBit2 urgent'));
        $this->assertSame(['$label1'], modern_keywords('\\Seen $label1'));
    }

    public function testIsoDatePrefersInternalDateThenHeaderThenTimestamp(): void
    {
        // Cypht's `timestamp` is not the message date: it must never win over real dates.
        $this->assertSame('2026-12-19T20:00:00Z', modern_iso_date('19-Dec-2026 20:00:00 +0000', 'x', 1797766140));
        $this->assertSame('1970-01-02T00:00:00Z', modern_iso_date('garbage', 'garbage', 86400));
        $this->assertSame('2026-12-19T20:00:00Z', modern_iso_date('19-Dec-2026 20:00:00 +0000', ' Sat, 01 Jan 2000 00:00:00 +0000'));
        $this->assertSame('2000-01-01T00:00:00Z', modern_iso_date('', ' Sat, 01 Jan 2000 00:00:00 +0000'));
        $this->assertNull(modern_iso_date('', 'not a date'));
    }

    /* ---------- message list from real lab data ---------- */

    public function testBuildListFromLabFixture(): void
    {
        $raw = self::fixture('list_raw.json');
        $list = modern_build_list($raw);
        $this->assertSame(MODERN_API_VERSION, $list['v']);
        $this->assertSame(count($raw), $list['count']);

        $dates = array_column($list['messages'], 'date');
        $byUid = [];
        foreach ($raw as $r) { $byUid[$r['server_id'] . $r['uid']] = gmdate('Y-m-d\TH:i:s\Z', strtotime($r['internal_date'])); }
        foreach ($list['messages'] as $m) {
            $this->assertSame($byUid[$m['account'] . $m['uid']], $m['date'], 'date comes from INTERNALDATE, not the fetch time');
        }
        $sorted = $dates;
        rsort($sorted);
        $this->assertSame($sorted, $dates, 'newest first across accounts');

        $byFrom = [];
        foreach ($list['messages'] as $m) { $byFrom[$m['from']['name']] = $m; }
        $this->assertTrue($byFrom['Emma Wilson']['unread']);
        $this->assertFalse($byFrom['Leo Martins']['unread']);
        $this->assertTrue($byFrom['Leo Martins']['flagged']);
        $this->assertSame('Invoice 1042 for December', $byFrom['Cloud Hosting']['subject']);
        $this->assertSame('Assunto com acentos ção', $byFrom['Ünïcödé Sender']['subject']);
        $this->assertTrue($byFrom['Maya Chen']['has_attachment']);
        $this->assertStringStartsWith('<', $byFrom['Maya Chen']['message_id']);
    }

    public function testListRowContainsOnlyContractFields(): void
    {
        $row = modern_normalize_list_message(self::fixture('list_raw.json')[0] + ['pass' => 'secret', 'site_config' => ['x' => 1]]);
        $this->assertSame([
            'id', 'account', 'folder', 'uid', 'from', 'to', 'subject', 'date', 'preview', 'size', 'unread', 'flagged',
            'answered', 'draft', 'has_attachment', 'important', 'message_id', 'in_reply_to',
        ], array_keys($row));
        $this->assertStringNotContainsString('secret', json_encode($row));
    }

    public function testBuildListDropsDuplicatesAndRowsWithoutUid(): void
    {
        $m = ['server_id' => 's1', 'folder' => '494e424f58', 'uid' => '5', 'flags' => '', 'timestamp' => 10];
        $list = modern_build_list([$m, $m, ['server_id' => 's1', 'uid' => ''], 'junk', ['uid' => '6', 'server_id' => 's2', 'folder' => 'aa']]);
        $this->assertSame(2, $list['count']);
    }

    public function testSortIsStableForEqualDates(): void
    {
        $rows = [['id' => 'b', 'date' => 'X'], ['id' => 'a', 'date' => 'X'], ['id' => 'c', 'date' => 'Y']];
        $this->assertSame(['c', 'a', 'b'], array_column(modern_sort_messages($rows), 'id'));
    }

    public function testImportanceFromPriority(): void
    {
        $this->assertTrue(modern_normalize_list_message(['uid' => '1', 'x-priority' => '1 (Highest)'])['important']);
        $this->assertFalse(modern_normalize_list_message(['uid' => '1', 'x-priority' => '3'])['important']);
        $this->assertFalse(modern_normalize_list_message(['uid' => '1', 'x-priority' => 0])['important']);
    }

    /* ---------- folders ---------- */

    public function testFolderTreeOrderingAndRoles(): void
    {
        $folders = [];
        foreach (['Invoices', 'Projects', 'Projects/Phase 3', 'Sent', 'INBOX', 'Trash', 'Archive', 'Drafts', 'Junk'] as $p) {
            $folders[$p] = ['name' => $p, 'delim' => '/', 'noselect' => false];
        }
        $roles = modern_role_map(['sent' => 'Sent', 'trash' => 'Trash', 'archive' => 'Archive', 'drafts' => 'Drafts', 'junk' => 'Junk'], []);
        $out = modern_build_folders($folders, ['INBOX' => ['unseen' => 2, 'messages' => 4]], $roles);
        $this->assertSame(['INBOX', 'Drafts', 'Sent', 'Archive', 'Junk', 'Trash', 'Invoices', 'Projects', 'Projects/Phase 3'], array_column($out, 'path'));
        $this->assertSame('inbox', $out[0]['role']);
        $this->assertSame(2, $out[0]['unread']);
        $this->assertNull($out[1]['unread'], 'unknown counts are null, not zero');
        $phase = $out[8];
        $this->assertSame(['Phase 3', 'Projects', 1], [$phase['name'], $phase['parent'], $phase['depth']]);
        $this->assertSame(bin2hex('Projects/Phase 3'), $phase['path_hex']);
    }

    public function testUserFolderMappingOverridesServer(): void
    {
        $map = modern_role_map(['sent' => 'Sent'], ['sent' => 'Outbox', 'bogus' => 'X', 'trash' => '']);
        $this->assertSame(['Outbox' => 'sent'], $map);
    }

    public function testNoselectFolderIsNotSelectable(): void
    {
        $out = modern_build_folders(['[Gmail]' => ['delim' => '/', 'noselect' => true]]);
        $this->assertFalse($out[0]['selectable']);
    }

    /* ---------- folder tree as shown ---------- */

    private static function folder(string $path, string $delim = '/', bool $noselect = false): array
    {
        return ['name' => $path, 'delim' => $delim, 'noselect' => $noselect];
    }

    public function testAccentedFolderNamesDecodeOnce(): void
    {
        $out = modern_build_folders([
            'Serviços' => self::folder('Serviços'), 'R&D' => self::folder('R&D'), '日本' => self::folder('日本'),
        ]);
        $this->assertSame(['R&D', 'Serviços', '日本'], array_column($out, 'name'), 'no second UTF7-IMAP decode');
    }

    public function testGmailContainerLiftsChildrenAndHidesItself(): void
    {
        $folders = [
            'INBOX' => self::folder('INBOX'),
            '[Gmail]' => self::folder('[Gmail]', '/', true),
            '[Gmail]/All Mail' => self::folder('[Gmail]/All Mail'),
            '[Gmail]/Drafts' => self::folder('[Gmail]/Drafts'),
            '[Gmail]/Important' => self::folder('[Gmail]/Important'),
            '[Gmail]/Sent Mail' => self::folder('[Gmail]/Sent Mail'),
            '[Gmail]/Spam' => self::folder('[Gmail]/Spam'),
            '[Gmail]/Starred' => self::folder('[Gmail]/Starred'),
            '[Gmail]/Trash' => self::folder('[Gmail]/Trash'),
            'Work' => self::folder('Work'),
            'Work/Clients' => self::folder('Work/Clients'),
        ];
        $roles = modern_role_map(['drafts' => '[Gmail]/Drafts', 'sent' => '[Gmail]/Sent Mail', 'flagged' => '[Gmail]/Starred',
            'all' => '[Gmail]/All Mail', 'junk' => '[Gmail]/Spam', 'trash' => '[Gmail]/Trash'], []);
        $out = modern_build_folders($folders, [], $roles);
        $this->assertSame(['INBOX', '[Gmail]/Drafts', '[Gmail]/Sent Mail', '[Gmail]/Starred', '[Gmail]/All Mail', '[Gmail]/Spam', '[Gmail]/Trash', '[Gmail]/Important', 'Work', 'Work/Clients'], array_column($out, 'path'));
        $this->assertSame('[Gmail]', $out[1]['parent'], 'parent stays the real server structure');
        $this->assertNull($out[1]['under'], 'lifted children stand at the top level');
        $this->assertSame([0, 0, 0, 0, 0, 0, 0, 0, 0, 1], array_column($out, 'level'));
        $this->assertSame('Work', $out[9]['under']);
        $this->assertNotContains('[Gmail]', array_column($out, 'path'), 'the container itself is left out');
    }

    public function testNamespaceInboxContainerLiftsChildren(): void
    {
        $folders = [
            'INBOX' => self::folder('INBOX', '.'),
            'INBOX.Sent' => self::folder('INBOX.Sent', '.'),
            'INBOX.Trash' => self::folder('INBOX.Trash', '.'),
            'INBOX.Work' => self::folder('INBOX.Work', '.'),
            'INBOX.Work.Clients' => self::folder('INBOX.Work.Clients', '.'),
        ];
        $roles = modern_role_map(['sent' => 'INBOX.Sent', 'trash' => 'INBOX.Trash'], []);
        $out = modern_build_folders($folders, [], $roles);
        $this->assertSame(['INBOX', 'INBOX.Sent', 'INBOX.Trash', 'INBOX.Work', 'INBOX.Work.Clients'], array_column($out, 'path'), 'rank: sent 2, trash 7, lifted without role 8');
        $this->assertSame([null, 0], [$out[1]['under'], $out[1]['level']]);
        $this->assertSame(['INBOX.Work', 1], [$out[4]['under'], $out[4]['level']]);
    }

    public function testInboxChildWithoutRoleStaysUnderInbox(): void
    {
        $out = modern_build_folders(['INBOX' => self::folder('INBOX'), 'INBOX/Receipts' => self::folder('INBOX/Receipts')]);
        $this->assertSame(['INBOX', 'INBOX/Receipts'], array_column($out, 'path'));
        $this->assertSame(['INBOX', 1], [$out[1]['under'], $out[1]['level']]);
    }

    public function testPlainNoselectFolderStaysWithItsChild(): void
    {
        $out = modern_build_folders(['Archive2009' => self::folder('Archive2009', '/', true), 'Archive2009/Old' => self::folder('Archive2009/Old')]);
        $this->assertSame(['Archive2009', 'Archive2009/Old'], array_column($out, 'path'));
        $this->assertFalse($out[0]['selectable']);
        $this->assertSame(['Archive2009', 1], [$out[1]['under'], $out[1]['level']]);
    }

    public function testTreeWalkKeepsChildrenRightAfterTheirParent(): void
    {
        $out = modern_build_folders([
            'Projects' => self::folder('Projects'), 'Projects-old' => self::folder('Projects-old'), 'Projects/Phase 3' => self::folder('Projects/Phase 3'),
        ]);
        $this->assertSame(['Projects', 'Projects/Phase 3', 'Projects-old'], array_column($out, 'path'), 'depth-first walk, not a sort of whole paths');
    }

    /* ---------- accounts ---------- */

    public function testAccountNeverLeaksCredentials(): void
    {
        $server = ['name' => 'Work', 'user' => 'work@lab.test', 'pass' => 'labpass', 'server' => '127.0.0.1',
            'port' => 143, 'tls' => false, 'access_token' => 'tok', 'refresh_token' => 'ref', 'type' => 'imap'];
        $a = modern_build_account('abc', $server, [], true);
        $this->assertSame(['id', 'name', 'address', 'type', 'connected', 'folders'], array_keys($a));
        $json = json_encode($a);
        foreach (['labpass', 'tok', 'ref', '127.0.0.1'] as $secret) {
            $this->assertStringNotContainsString($secret, $json);
        }
    }

    /* ---------- message content ---------- */

    public static function remoteResources(): array
    {
        return [
            'img double quotes' => ['<img src="https://t.example/p.gif">', 1],
            'img single quotes' => ["<img src='http://t.example/p.gif'>", 1],
            'protocol relative' => ['<img src="//t.example/p.gif">', 1],
            'srcset' => ['<img srcset="https://t.example/a.png 2x">', 1],
            'background attr' => ['<td background="https://t.example/bg.png">', 1],
            'video poster' => ['<video poster="https://t.example/p.png"></video>', 1],
            'data uri kept' => ['<img src="data:image/png;base64,AAAA">', 0],
            'cid kept' => ['<img src="cid:part1">', 0],
            'uppercase attr' => ['<IMG SRC="HTTPS://T.EXAMPLE/P.GIF">', 1],
        ];
    }

    #[DataProvider('remoteResources')]
    public function testRemoteResourcesAreBlocked(string $html, int $expected): void
    {
        $out = modern_block_remote_resources($html, $count);
        $this->assertSame($expected, $count);
        if ($expected > 0) {
            $this->assertDoesNotMatchRegularExpression('/\s(src|srcset|background|poster)\s*=\s*["\']\s*(https?:)?\/\//i', $out);
        }
    }

    public function testAttachmentsFromNestedStructure(): void
    {
        $struct = [
            '0' => ['type' => 'multipart', 'subtype' => 'mixed', 'subs' => [
                '1' => ['type' => 'text', 'subtype' => 'plain', 'size' => 10],
                '2' => ['type' => 'application', 'subtype' => 'pdf', 'size' => 1234,
                    'attributes' => ['name' => '=?utf-8?q?Proposal_=C3=A7.pdf?=']],
                '3' => ['type' => 'image', 'subtype' => 'png', 'size' => 5, 'disposition' => ['attachment' => []]],
            ]],
        ];
        $att = modern_collect_attachments($struct);
        $this->assertCount(2, $att);
        $this->assertSame(['2', 'Proposal ç.pdf', 'application/pdf', 1234, false], array_values($att[0]));
        $this->assertSame('attachment', $att[1]['name']);
    }

    public function testAttachmentsFromRealCyphtStructure(): void
    {
        $att = modern_collect_attachments(self::fixture('struct_attachment.json'));
        $this->assertSame([['part' => '0.2', 'name' => 'Proposal_rev2.pdf', 'mime' => 'application/pdf', 'size' => 18, 'inline' => false]], $att);
    }

    public function testInlinePartIsMarkedInline(): void
    {
        $att = modern_collect_attachments(['1' => ['type' => 'image', 'subtype' => 'png', 'file_attributes' => ['inline' => ['filename', 'logo.png']]]]);
        $this->assertTrue($att[0]['inline']);
        $this->assertSame('logo.png', $att[0]['name']);
    }

    public function testAttachmentWalkIsBoundedOnDeepStructures(): void
    {
        $s = ['type' => 'application', 'subtype' => 'zip', 'attributes' => ['name' => 'leaf.zip']];
        for ($i = 0; $i < 60; $i++) { $s = ['type' => 'multipart', 'subs' => ['1' => $s]]; }
        $this->assertSame([], modern_collect_attachments(['1' => $s]), 'stops at depth 20 instead of recursing forever');
    }

    /* ---------- request guard ---------- */

    public static function guardCases(): array
    {
        $h = '127.0.0.1:8080';
        return [
            'ok with origin' => ['POST', true, true, 'http://127.0.0.1:8080', null, $h, null],
            'ok with referer only' => ['POST', true, true, null, 'http://127.0.0.1:8080/?page=x', $h, null],
            'ok when host has no port' => ['POST', true, true, 'https://mail.example', null, 'mail.example', null],
            'GET refused' => ['GET', true, true, 'http://127.0.0.1:8080', null, $h, 'method'],
            'missing key' => ['POST', false, false, 'http://127.0.0.1:8080', null, $h, 'key'],
            'invalid key' => ['POST', true, false, 'http://127.0.0.1:8080', null, $h, 'key'],
            'foreign origin' => ['POST', true, true, 'https://evil.example', null, $h, 'origin'],
            'foreign origin beats good referer' => ['POST', true, true, 'https://evil.example', 'http://127.0.0.1:8080/', $h, 'origin'],
            'no origin no referer' => ['POST', true, true, null, null, $h, 'origin'],
            'null origin falls back to referer' => ['POST', true, true, 'null', 'http://127.0.0.1:8080/', $h, null],
            'port mismatch' => ['POST', true, true, 'http://127.0.0.1:9999', null, $h, 'origin'],
            'lookalike host' => ['POST', true, true, 'http://127.0.0.1.evil.example:8080', null, $h, 'origin'],
            'non-http scheme' => ['POST', true, true, 'file://127.0.0.1:8080', null, $h, 'origin'],
            'empty host header' => ['POST', true, true, 'http://127.0.0.1:8080', null, '', 'origin'],
        ];
    }

    #[DataProvider('guardCases')]
    public function testGuard($method, $hasKey, $valid, $origin, $referer, $host, $expected): void
    {
        $this->assertSame($expected, modern_guard_check($method, $hasKey, $valid, $origin, $referer, $host));
    }

    /* ---------- argument validation ---------- */

    public static function argCases(): array
    {
        $m = 'ajax_modern_message';
        $l = 'ajax_modern_list';
        $s = 'ajax_modern_search';
        $q = ['modern_query' => '{"text":"x"}'];
        return [
            'message ok' => [$m, ['imap_msg_uid' => '9', 'imap_server_id' => '6b27bbba8d85c', 'folder' => '494e424f58', 'imap_prefetch' => true], true],
            'message uid not numeric' => [$m, ['imap_msg_uid' => '9 OR 1', 'imap_server_id' => 'a', 'folder' => '494e'], false],
            'message odd hex' => [$m, ['imap_msg_uid' => '9', 'imap_server_id' => 'a', 'folder' => '494'], false],
            'message nul byte' => [$m, ['imap_msg_uid' => '9', 'imap_server_id' => 'a', 'folder' => "494e\x00"], false],
            'message array param' => [$m, ['imap_msg_uid' => ['9'], 'imap_server_id' => 'a', 'folder' => '494e'], false],
            'message path traversal id' => [$m, ['imap_msg_uid' => '9', 'imap_server_id' => '../x', 'folder' => '494e'], false],
            'list combined' => [$l, ['list_path' => 'combined_inbox'], true],
            'list folder' => [$l, ['list_path' => 'imap_abc_494e424f58'], true],
            'list folder odd hex' => [$l, ['list_path' => 'imap_abc_494e424f5'], false],
            'list unknown name' => [$l, ['list_path' => 'everything'], false],
            'list missing' => [$l, [], false],
            'list ids ok' => [$l, ['list_path' => 'combined_inbox', 'imap_server_ids' => 'a,b', 'imap_folder_ids' => 'aa,bb'], true],
            'list ids bad' => [$l, ['list_path' => 'combined_inbox', 'imap_server_ids' => 'a,b;c'], false],
            'accounts takes no args' => ['ajax_modern_accounts', [], true],
            'search inboxes ok' => [$s, $q, true],
            'search folder ok' => [$s, $q + ['modern_scope' => 'folder', 'imap_server_id' => 'a1', 'folder' => '494e424f58'], true],
            'search folder missing folder' => [$s, $q + ['modern_scope' => 'folder', 'imap_server_id' => 'a1'], false],
            'search folder missing server' => [$s, $q + ['modern_scope' => 'folder', 'folder' => '494e424f58'], false],
            'search folder bad hex' => [$s, $q + ['modern_scope' => 'folder', 'imap_server_id' => 'a1', 'folder' => 'zz'], false],
            'search folder bad mailbox name' => [$s, $q + ['modern_scope' => 'folder', 'imap_server_id' => 'a1', 'folder' => bin2hex("a\"b")], false],
            'search folder given with inboxes' => [$s, $q + ['imap_server_id' => 'a1', 'folder' => '494e424f58'], false],
            'search folder given with everywhere' => [$s, $q + ['modern_scope' => 'everywhere', 'folder' => '494e424f58'], false],
            'accounts names ok' => ['ajax_modern_accounts', ['modern_action' => 'names'], true],
            'accounts other action' => ['ajax_modern_accounts', ['modern_action' => 'folders'], false],
            'accounts id ok' => ['ajax_modern_accounts', ['imap_server_id' => 'a1b2C3_-'], true],
            'accounts id bad' => ['ajax_modern_accounts', ['imap_server_id' => 'a;b'], false],
            'accounts id array' => ['ajax_modern_accounts', ['imap_server_id' => ['a']], false],
            'accounts id and action together' => ['ajax_modern_accounts', ['imap_server_id' => 'a1', 'modern_action' => 'names'], false],
        ];
    }

    #[DataProvider('argCases')]
    public function testValidArgs(string $page, array $post, bool $ok): void
    {
        $this->assertSame($ok, modern_valid_args($post, $page));
    }

    /* ---------- guard default ---------- */

    public function testUnknownModernPageIsRefused(): void
    {
        $this->assertFalse(modern_valid_args([], 'ajax_modern_x'));
        $this->assertFalse(modern_valid_args(['imap_server_id' => '1'], 'ajax_modern_block_new'));
    }

    public function testPagesWithoutArgumentsStillPass(): void
    {
        foreach (['ajax_modern_about', 'ajax_modern_accounts', 'ajax_modern_identities', 'ajax_modern_scheduled'] as $page) {
            $this->assertTrue(modern_valid_args([], $page), $page);
        }
    }

    public function testPagesKeepTheirOwnChecks(): void
    {
        $this->assertTrue(modern_valid_args(['modern_query' => 'ab'], 'ajax_modern_contacts'));
        $this->assertFalse(modern_valid_args([], 'ajax_modern_contacts'));
        $block = ['imap_server_id' => 'a1', 'folder' => '494e424f58', 'imap_msg_uid' => '5', 'scope' => 'sender'];
        $this->assertTrue(modern_valid_args($block + ['modern_action' => 'status'], 'ajax_modern_block'));
        $this->assertFalse(modern_valid_args($block + ['modern_action' => 'toggle'], 'ajax_modern_block'));
    }

    /** A page added to setup.php without a branch in modern_valid_args (or a PAGES entry in the security suite) fails here. */
    public function testEveryRegisteredPageHasABranchAndASecurityEntry(): void
    {
        $setup = file_get_contents(__DIR__ . '/../../modules/api_json/setup.php');
        preg_match('/allowed_pages.*?allowed_output/s', $setup, $block);
        preg_match_all("/'(ajax_modern_[a-z_]+)'/", $block[0], $m);
        $pages = array_unique($m[1]);
        $this->assertGreaterThan(20, count($pages));
        $fn = file_get_contents(__DIR__ . '/../../modules/api_json/functions.php');
        preg_match('/function modern_valid_args.*?\n\}\}/s', $fn, $body);
        $security = file_get_contents(__DIR__ . '/../integration/test_security.py');
        foreach ($pages as $page) {
            $this->assertStringContainsString("'$page'", $body[0], "$page has no branch in modern_valid_args");
            $this->assertStringContainsString('"' . $page . '"', $security, "$page is missing from PAGES in test_security.py");
        }
    }

    /* ---------- block sender ---------- */

    #[DataProvider('blockAddresses')]
    public function testBlockAddressCheck(string $addr, bool $ok): void
    {
        $this->assertSame($ok, modern_block_address_ok($addr), bin2hex($addr));
    }

    public static function blockAddresses(): array
    {
        return [
            'atom' => ['a.b+c@example.test', true],
            'all atext symbols' => ["a!#$%&'*+/=?^_`{|}~-z@example.test", true],
            'domain block' => ['*@example.test', true],
            'quoted local part' => ['"a b"@example.test', false],
            'quote inside' => ['a"b@example.test', false],
            'backslash' => ['a\\b@example.test', false],
            'CR' => ["a\rb@example.test", false],
            'LF' => ["a\nb@example.test", false],
            'trailing LF' => ["a@example.test\n", false],
            'NUL' => ["a\0b@example.test", false],
            'DEL' => ["a\x7fb@example.test", false],
            'quoted with DEL' => ["\"#-\x7f]\"@example.test", false],
            'no domain' => ['a@', false],
            'space' => ['a b@example.test', false],
        ];
    }
}
