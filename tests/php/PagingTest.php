<?php

declare(strict_types=1);

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../modules/api_json/functions.php';

final class PagingTest extends TestCase
{
    private static function rows(string $src, array $dates): array
    {
        return array_map(fn ($d, $i) => ['id' => "$src:$i", 'date' => $d], $dates, array_keys($dates));
    }

    public function testCursorRoundTrip(): void
    {
        $o = ['6b27bbba8349c:494e424f58' => 20, 'abc:4f62726173' => 0];
        $this->assertSame($o, modern_cursor_decode(modern_cursor_encode($o)));
    }

    public static function badCursors(): array
    {
        $enc = fn ($v) => rtrim(strtr(base64_encode(json_encode($v)), '+/', '-_'), '=');
        return [
            'empty' => [''],
            'not base64url' => ['abc+/='],
            'not json' => [rtrim(strtr(base64_encode('{nope'), '+/', '-_'), '=')],
            'wrong version' => [$enc(['v' => 2, 'o' => []])],
            'negative offset' => [$enc(['v' => 1, 'o' => ['a:49' => -1]])],
            'huge offset' => [$enc(['v' => 1, 'o' => ['a:49' => 99999999]])],
            'string offset' => [$enc(['v' => 1, 'o' => ['a:49' => '5']])],
            'bad key' => [$enc(['v' => 1, 'o' => ['../x' => 1]])],
            'odd hex key' => [$enc(['v' => 1, 'o' => ['a:494' => 1]])],
            'too many keys' => [$enc(['v' => 1, 'o' => array_fill_keys(array_map(fn ($i) => "s$i:49", range(1, 201)), 1)])],
            'too long' => [str_repeat('A', 9000)],
            'array' => [['x']],
        ];
    }

    #[DataProvider('badCursors')]
    public function testBadCursorsAreRejected($c): void
    {
        $this->assertNull(modern_cursor_decode($c));
    }

    public function testMergeTakesNewestAcrossSourcesAndAdvancesOffsets(): void
    {
        $sources = [
            'a:49' => ['offset' => 0, 'total' => 3, 'rows' => self::rows('a', ['2026-12-20', '2026-12-10', '2026-12-01'])],
            'b:49' => ['offset' => 5, 'total' => 7, 'rows' => self::rows('b', ['2026-12-15', '2026-12-05'])],
        ];
        $r = modern_merge_page($sources, 3);
        $this->assertSame(['a:0', 'b:0', 'a:1'], array_column($r['messages'], 'id'));
        $this->assertSame(['a:49' => 2, 'b:49' => 6], $r['offsets']);
        $this->assertTrue($r['has_more']);
        $this->assertSame(10, $r['total']);
        $this->assertArrayNotHasKey('_src', $r['messages'][0]);
    }

    public function testWalkingAllPagesYieldsEveryMessageOnceInOrder(): void
    {
        // Simulates the server: each page re-reads each source from its offset.
        $data = [
            'a:49' => array_map(fn ($i) => sprintf('2026-12-%02d', 31 - $i * 2), range(0, 14)),
            'b:49' => array_map(fn ($i) => sprintf('2026-12-%02dT1', 30 - $i * 3), range(0, 9)),
            'c:49' => [],
        ];
        $offsets = [];
        $seen = [];
        for ($guard = 0; $guard < 20; $guard++) {
            $sources = [];
            foreach ($data as $k => $dates) {
                $off = $offsets[$k] ?? 0;
                $sources[$k] = ['offset' => $off, 'total' => count($dates), 'rows' => array_map(fn ($d, $i) => ['id' => "$k#" . ($off + $i), 'date' => $d], array_slice($dates, $off, 4), array_keys(array_slice($dates, $off, 4)))];
            }
            $page = modern_merge_page($sources, 4);
            $seen = array_merge($seen, $page['messages']);
            $offsets = modern_cursor_decode(modern_cursor_encode($page['offsets']));
            if (!$page['has_more']) { break; }
        }
        $this->assertCount(25, $seen);
        $this->assertCount(25, array_unique(array_column($seen, 'id')));
        $dates = array_column($seen, 'date');
        $sorted = $dates;
        rsort($sorted);
        $this->assertSame($sorted, $dates);
    }

    public function testLimitIsClamped(): void
    {
        $rows = self::rows('a', array_fill(0, 300, '2026-01-01'));
        $this->assertCount(200, modern_merge_page(['a:49' => ['offset' => 0, 'total' => 300, 'rows' => $rows]], 9999)['messages']);
        $this->assertCount(1, modern_merge_page(['a:49' => ['offset' => 0, 'total' => 300, 'rows' => $rows]], 0)['messages']);
    }

    public function testPreviewParser(): void
    {
        $rows = [
            ['*', '1', 'FETCH', '(', 'UID', '9', 'PREVIEW', "Bom dia,\r\n  Segue em anexo", ')'],
            ['*', '2', 'FETCH', '(', 'UID', '10', 'PREVIEW', 'NIL', ')'],
            ['*', '3', 'FETCH', '(', 'PREVIEW', str_repeat('x', 500), 'UID', '11', ')'],
            ['A1', 'OK', 'Fetch', 'completed'],
            'junk',
        ];
        $p = modern_parse_preview_rows($rows);
        $this->assertSame('Bom dia, Segue em anexo', $p['9']);
        $this->assertArrayNotHasKey('10', $p);
        $this->assertSame(300, mb_strlen($p['11']));
    }

    public function testListFilter(): void
    {
        $this->assertSame('UNSEEN', modern_list_filter('unread'));
        $this->assertSame('FLAGGED', modern_list_filter('flagged'));
        $this->assertSame('ALL', modern_list_filter('combined_inbox'));
        $this->assertSame('ALL', modern_list_filter('imap_a_49'));
    }

    public static function flagArgs(): array
    {
        $ok = ['imap_server_id' => 'abc', 'folder' => '494e424f58', 'modern_uids' => '9,10', 'modern_action' => 'read'];
        return [
            'ok' => [$ok, true],
            'unflag ok' => [['modern_action' => 'unflag'] + $ok, true],
            'unknown action' => [['modern_action' => 'delete'] + $ok, false],
            'uids with space' => [['modern_uids' => '9, 10'] + $ok, false],
            'uids star' => [['modern_uids' => '1:*'] + $ok, false],
            'too many uids' => [['modern_uids' => implode(',', range(1, 101))] + $ok, false],
            'uids array' => [['modern_uids' => ['9']] + $ok, false],
            'bad folder' => [['folder' => 'INBOX'] + $ok, false],
        ];
    }

    #[DataProvider('flagArgs')]
    public function testFlagArgs(array $post, bool $ok): void
    {
        $this->assertSame($ok, modern_valid_args($post, 'ajax_modern_flag'));
    }

    public function testMessageRequiresReadOnlyFetch(): void
    {
        $m = ['imap_msg_uid' => '9', 'imap_server_id' => 'abc', 'folder' => '494e424f58'];
        $this->assertFalse(modern_valid_args($m, 'ajax_modern_message'), 'without imap_prefetch the fetch would mark the message read');
        $this->assertTrue(modern_valid_args($m + ['imap_prefetch' => true], 'ajax_modern_message'));
    }

    public function testListPagingArgs(): void
    {
        $base = ['list_path' => 'combined_inbox'];
        $this->assertTrue(modern_valid_args($base + ['modern_limit' => '20', 'modern_cursor' => modern_cursor_encode(['a:49' => 1])], 'ajax_modern_list'));
        $this->assertTrue(modern_valid_args($base + ['modern_cursor' => ''], 'ajax_modern_list'));
        $this->assertFalse(modern_valid_args($base + ['modern_cursor' => 'garbage!'], 'ajax_modern_list'));
        $this->assertFalse(modern_valid_args($base + ['modern_limit' => '5'], 'ajax_modern_list'));
        $this->assertFalse(modern_valid_args($base + ['modern_limit' => '1000'], 'ajax_modern_list'));
    }
}
