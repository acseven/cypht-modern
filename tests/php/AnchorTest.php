<?php
use PHPUnit\Framework\TestCase;

/** `$` also matches before a last newline; request patterns carry the D modifier. */
final class AnchorTest extends TestCase {
    public function testTrailingNewlineIsRefused(): void {
        $hex = '494e424f58';
        $one = ['imap_server_id' => 'work', 'folder' => $hex];
        $msg = $one + ['imap_msg_uid' => '1'];
        $send = ['smtp_send' => '1', 'compose_smtp_id' => 'abc', 'compose_to' => 'a@b.example', 'compose_subject' => 's',
                 'compose_body' => 'b', 'modern_format' => 'plain', 'draft_id' => '0',
                 'compose_in_reply_to' => '<a@b>', 'compose_msg_path' => "imap_work_$hex", 'compose_msg_uid' => '1'];
        $draft = ['draft_smtp' => 'abc', 'draft_subject' => 's', 'draft_body' => 'b', 'modern_format' => 'plain', 'draft_id' => '0', 'draft_in_reply_to' => '<a@b>'];
        $cases = [
            ['ajax_modern_send', $send, ['compose_smtp_id', 'draft_id', 'compose_in_reply_to', 'compose_msg_path', 'compose_msg_uid']],
            ['ajax_modern_draft', $draft, ['draft_smtp', 'draft_id', 'draft_in_reply_to']],
            ['ajax_modern_tag', ['modern_items' => "work:$hex:1", 'modern_action' => 'add', 'modern_tag' => 'x'], ['modern_items', 'modern_tag']],
            ['ajax_modern_folders', $one, ['imap_server_id']],
            ['ajax_modern_block', $msg + ['modern_action' => 'status', 'scope' => 'sender'], ['imap_msg_uid']],
            ['ajax_modern_part', $msg + ['modern_part' => '1.2', 'modern_mode' => 'preview'], ['imap_msg_uid', 'modern_part']],
            ['ajax_modern_reattach', $msg + ['modern_parts' => '1,2'], ['modern_parts']],
            ['ajax_modern_message', $msg + ['imap_prefetch' => '1'], ['imap_msg_uid']],
            ['ajax_modern_previews', $one + ['modern_uids' => '1,2'], ['modern_uids']],
            ['ajax_modern_flag', $one + ['modern_uids' => '1,2', 'modern_action' => 'read'], ['modern_uids']],
            ['ajax_modern_list', ['list_path' => "imap_work_$hex", 'modern_limit' => '50'], ['list_path', 'modern_limit']],
        ];
        foreach ($cases as [$page, $post, $keys]) {
            $this->assertTrue(modern_valid_args($post, $page), $page);
            foreach ($keys as $k) { $this->assertFalse(modern_valid_args([$k => $post[$k] . "\n"] + $post, $page), "$page $k"); }
        }
        $now = gmmktime(0, 0, 0, 1, 1, 2030);
        $this->assertFalse(modern_valid_until("203001020000\n", $now));
        $this->assertFalse(modern_valid_schedule("2030-01-02T00:00:00Z\n", '', $now));
        $this->assertNull(modern_parse_items("work:$hex:1\n"));
        $this->assertNull(modern_parse_dest("work:$hex\n"));
        $this->assertNull(modern_cursor_decode(modern_cursor_encode([]) . "\n"));
        $this->assertNull(modern_cursor_decode(modern_cursor_encode(["work:$hex\n" => 1])));
        $this->assertNull(modern_parse_settings('{"account_order":["work\n"]}'));
    }
}
