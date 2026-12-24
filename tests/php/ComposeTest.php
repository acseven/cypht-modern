<?php
use PHPUnit\Framework\TestCase;

final class ComposeTest extends TestCase {
    private function send(array $over = []): array {
        return array_merge(['smtp_send' => 1, 'compose_smtp_id' => 'abc.1', 'compose_to' => 'a@b.example', 'compose_subject' => 's',
            'compose_body' => 'b', 'modern_format' => 'plain', 'draft_id' => '0'], $over);
    }

    public function testSendShapes(): void {
        $this->assertTrue(modern_valid_args($this->send(), 'ajax_modern_send'));
        $this->assertTrue(modern_valid_args($this->send(['compose_in_reply_to' => '<x@y>', 'compose_msg_path' => 'imap_a_494e', 'compose_msg_uid' => 3]), 'ajax_modern_send'));
        foreach ([
            ['compose_subject' => "a\r\nBcc: x"], ['compose_to' => "a@b\nBcc: x"], ['compose_cc' => "a\0"], ['compose_bcc' => "x\r"],
            ['compose_in_reply_to' => 'not-angle'], ['compose_in_reply_to' => "<a>\r\n"], ['modern_format' => 'html'], ['smtp_send' => 0],
            ['compose_smtp_id' => '../x'], ['draft_id' => 'x'], ['send_uploaded_files' => '["../etc/passwd"]'], ['send_uploaded_files' => 'a,b'],
            ['compose_msg_path' => 'imap_a_494e'], ['compose_msg_path' => 'pop_a_494e', 'compose_msg_uid' => 1],
        ] as $bad) {
            $this->assertFalse(modern_valid_args($this->send($bad), 'ajax_modern_send'), json_encode($bad));
        }
    }

    public function testDraftShapes(): void {
        $ok = ['draft_smtp' => 'abc.1', 'draft_subject' => 's', 'draft_body' => 'b', 'modern_format' => 'markdown', 'draft_id' => '12'];
        $this->assertTrue(modern_valid_args($ok, 'ajax_modern_draft'));
        $this->assertFalse(modern_valid_args(array_merge($ok, ['draft_subject' => "x\ny"]), 'ajax_modern_draft'));
        $this->assertFalse(modern_valid_args(array_merge($ok, ['uploaded_files' => '["a/b"]']), 'ajax_modern_draft'));
    }

    public function testScheduleTakesNoDraftNumber(): void {
        $new = ['draft_smtp' => 'abc.1', 'draft_subject' => 's', 'draft_body' => 'b', 'modern_format' => 'plain', 'draft_id' => '0',
                'schedule' => gmdate('Y-m-d\TH:i:00\Z', time() + 3600)];
        $this->assertTrue(modern_valid_args($new, 'ajax_modern_draft'));
        $this->assertFalse(modern_valid_args(['draft_id' => '12'] + $new, 'ajax_modern_draft'));
        $this->assertFalse(modern_valid_args(['draft_id' => '-1'] + $new, 'ajax_modern_draft'));
        $this->assertTrue(modern_valid_args(['draft_id' => '12', 'schedule' => ''] + $new, 'ajax_modern_draft'));
    }

    public function testAttachmentNames(): void {
        $this->assertSame('report.pdf', modern_attachment_name('../../etc/report.pdf'));
        $this->assertSame('a.pdf', modern_attachment_name('C:\\Users\\x\\a.pdf'));
        $this->assertSame('ab.txt', modern_attachment_name("a\x00b.txt"));
        $this->assertSame('', modern_attachment_name('..'));
        $this->assertSame('htaccess', modern_attachment_name('.htaccess.'), 'no hidden files');
        $this->assertSame('', modern_attachment_name(str_repeat('a', 300)));
        $this->assertTrue(modern_valid_args(['modern_remove' => 'a.pdf'], 'ajax_modern_attach'));
        $this->assertFalse(modern_valid_args(['modern_remove' => '../a.pdf'], 'ajax_modern_attach'));
    }

    public function testIdentities(): void {
        $smtp = [['id' => 's1', 'name' => 'SMTP 1', 'user' => 'u@x'], ['id' => 's2', 'name' => 'Bare', 'user' => 'bare@x']];
        $profiles = [['smtp_id' => 's1', 'name' => 'Emma', 'address' => 'emma@x', 'type' => 'imap', 'user' => 'emma@x', 'server' => 'h', 'default' => true, 'sig' => 'A'],
                     ['smtp_id' => 's1', 'name' => 'Emma 2', 'address' => 'emma2@x', 'type' => 'imap', 'user' => 'emma@x', 'server' => 'h']];
        $out = modern_identities($smtp, $profiles, fn ($u, $s) => 'imap1');
        $this->assertSame(['s1.1', 's1.2', 's2'], array_column($out, 'id'));
        $this->assertSame('imap1', $out[0]['account']);
        $this->assertTrue($out[0]['default']);
        $this->assertNull($out[2]['account']);
        $this->assertSame('bare@x', $out[2]['address']);
    }
}
