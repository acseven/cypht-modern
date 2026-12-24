<?php
require_once __DIR__ . '/../../modules/api_json/functions.php';

use PHPUnit\Framework\TestCase;

final class MoveTest extends TestCase {
    public function testItemsParse(): void {
        $this->assertSame([['work', '494e424f58', '12'], ['studio', '4172', '7']], modern_parse_items('work:494E424F58:12,studio:4172:7'));
        foreach (['', 'work:494e:12,', 'work:494:12', 'work:zz:1', 'work:494e:-1', 'a b:494e:1', 'work:494e:1;x', str_repeat('a', 70) . ':49:1'] as $bad) {
            $this->assertNull(modern_parse_items($bad), $bad);
        }
        $this->assertNull(modern_parse_items(implode(',', array_fill(0, 101, 'a:49:1'))), 'max 100');
        $this->assertCount(100, modern_parse_items(implode(',', array_fill(0, 100, 'a:49:1'))));
    }

    public function testDestParse(): void {
        $this->assertSame(['work', '4172'], modern_parse_dest('work:4172'));
        foreach (['work', 'work:', 'work:417', 'work:4172:1', ':4172'] as $bad) { $this->assertNull(modern_parse_dest($bad), $bad); }
    }

    public function testGrouping(): void {
        $g = modern_group_items([['a', '49', '1'], ['b', '49', '2'], ['a', '50', '3'], ['a', '49', '4']]);
        $this->assertSame(['a' => ['49' => ['1', '4'], '50' => ['3']], 'b' => ['49' => ['2']]], $g);
    }

    public function testMoveArgs(): void {
        $ok = ['modern_action' => 'move', 'modern_items' => 'a:49:1', 'modern_dest' => 'b:50'];
        $this->assertTrue(modern_valid_args($ok, 'ajax_modern_move'));
        $this->assertTrue(modern_valid_args(['modern_action' => 'trash', 'modern_items' => 'a:49:1'], 'ajax_modern_move'));
        $this->assertFalse(modern_valid_args(['modern_action' => 'move', 'modern_items' => 'a:49:1'], 'ajax_modern_move'), 'move needs a destination');
        $this->assertFalse(modern_valid_args(['modern_action' => 'trash', 'modern_items' => 'a:49:1', 'modern_dest' => 'b:50'], 'ajax_modern_move'), 'trash takes no destination');
        $this->assertFalse(modern_valid_args(['modern_action' => 'expunge', 'modern_items' => 'a:49:1'], 'ajax_modern_move'));
        $this->assertFalse(modern_valid_args(['modern_action' => 'move', 'modern_dest' => 'b:50'], 'ajax_modern_move'), 'move needs a destination');
    }

    public function testAppendMeta(): void {
        // a normal FETCH line; the tagged completion line is ignored
        $this->assertSame(
            ['seen' => true, 'flags' => ['\Seen', '\Flagged'], 'keywords' => [], 'date' => '05-Feb-2020 10:11:12 +0000'],
            modern_append_meta(['* 1 FETCH (UID 44 FLAGS (\Seen \Flagged) INTERNALDATE "05-Feb-2020 10:11:12 +0000")', 'A1 OK Fetch completed'])
        );
        // a day with a leading space
        $this->assertSame(
            ' 1-Feb-2020 09:08:07 +0000',
            modern_append_meta(['* 2 FETCH (FLAGS () INTERNALDATE " 1-Feb-2020 09:08:07 +0000")'])['date']
        );
        // lower-case \seen is the same flag; \Recent and \Deleted are never copied
        $m = modern_append_meta(['* 3 FETCH (FLAGS (\seen \Recent \Deleted))']);
        $this->assertTrue($m['seen']);
        $this->assertSame(['\Seen'], $m['flags']);
        // $Forwarded and a custom tag are kept as keywords
        $m = modern_append_meta(['* 4 FETCH (FLAGS (\Seen $Forwarded ProjectX $label1))']);
        $this->assertSame(['$Forwarded', 'ProjectX', '$label1'], $m['keywords']);
        // a keyword holding ( " or a CR is rejected whole
        $m = modern_append_meta(['* 5 FETCH (FLAGS (Bad' . "\r" . 'Tag Quo"te Par(En))']);
        $this->assertSame([], $m['keywords']);
        // no INTERNALDATE gives null
        $m = modern_append_meta(['* 6 FETCH (FLAGS (\Seen))']);
        $this->assertNull($m['date']);
        $this->assertFalse(modern_append_meta([])['seen']);
    }

    /** A raw message with the given headers, a body after the empty line. */
    private function raw(string $headers, string $body = 'body'): string {
        return $headers . "\r\n\r\n" . $body . "\r\n";
    }

    public function testTrueDate(): void {
        $today = '13-Feb-2026 12:00:00 +0000';
        // the TOP Received is used, never a lower one, and never the Date header beside it
        $raw = $this->raw("Received: from mx1.lab.test by lab.test; Fri, 01 Mar 2024 08:00:00 +0000\r\nReceived: from relay.lab.test by mx1.lab.test; Thu, 29 Feb 2024 07:00:00 +0000\r\nDate: Mon, 04 Mar 2024 09:00:00 +0000");
        $this->assertSame('01-Mar-2024 08:00:00 +0000', modern_true_date($today, $raw));
        // a folded Received unfolds before the last ';' is found
        $raw = $this->raw("Received: from mx1.lab.test (mx1.lab.test [192.0.2.1])\r\n\tby lab.test with ESMTPS id 1;\r\n\tFri, 01 Mar 2024 08:00:00 +0000");
        $this->assertSame('01-Mar-2024 08:00:00 +0000', modern_true_date($today, $raw));
        // a comment after the date is dropped before strtotime
        $raw = $this->raw("Received: from mx1.lab.test by lab.test; Fri, 01 Mar 2024 08:00:00 +0000 (delivered to lab.test)");
        $this->assertSame('01-Mar-2024 08:00:00 +0000', modern_true_date($today, $raw));
        // no Received header at all: the Date header
        $this->assertSame('04-Mar-2024 09:00:00 +0000', modern_true_date($today, $this->raw("Date: Mon, 04 Mar 2024 09:00:00 +0000")));
        // less than 24 hours before INTERNALDATE: unchanged
        $this->assertSame($today, modern_true_date($today, $this->raw("Received: from mx1.lab.test by lab.test; Fri, 13 Feb 2026 11:00:00 +0000")));
        // exactly 24 hours is not MORE than 24 hours: unchanged
        $this->assertSame($today, modern_true_date($today, $this->raw("Received: from mx1.lab.test by lab.test; Thu, 12 Feb 2026 12:00:00 +0000")));
        // the header date is later than INTERNALDATE: unchanged
        $this->assertSame($today, modern_true_date($today, $this->raw("Received: from mx1.lab.test by lab.test; Sat, 14 Feb 2026 08:00:00 +0000")));
        // a top Received without a parseable date: unchanged
        $this->assertSame($today, modern_true_date($today, $this->raw("Received: from mx1.lab.test by lab.test; someday maybe")));
        // a Received in the body is ignored; the Date header of the header block wins
        $raw = $this->raw("Date: Mon, 04 Mar 2024 09:00:00 +0000", "Received: from fake by fake; Fri, 01 Mar 2024 08:00:00 +0000\r\nbody line\r\n");
        $this->assertSame('04-Mar-2024 09:00:00 +0000', modern_true_date($today, $raw));
        // no date header at all: unchanged
        $this->assertSame($today, modern_true_date($today, $this->raw("Subject: nothing")));
    }
}
