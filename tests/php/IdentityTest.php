<?php
use PHPUnit\Framework\TestCase;

/** ajax_modern_identity: argument shapes and the output allow-list. */
final class IdentityTest extends TestCase {
    private function create(array $over = []): array {
        return $over + ['modern_action' => 'create', 'modern_name' => 'Emma Test', 'modern_address' => 'emma@example.test',
            'modern_replyto' => 'emma@example.test', 'imap_server_id' => 'imap1', 'modern_smtp' => 'smtp1'];
    }
    private function ok(array $p): bool { return modern_valid_args($p, 'ajax_modern_identity'); }

    public function testGoodShapes(): void {
        $this->assertTrue($this->ok($this->create()));
        $this->assertTrue($this->ok($this->create(['modern_replyto' => 'r@example.test', 'modern_remark' => "line 1\nline 2"])));
        $this->assertTrue($this->ok(['modern_action' => 'edit', 'modern_profile' => 'abc123'] + $this->create()));
        $this->assertTrue($this->ok(['modern_action' => 'delete', 'modern_profile' => 'abc123']));
        $this->assertTrue($this->ok(['modern_action' => 'default', 'modern_profile' => 'abc123']));
    }

    public function testBadAction(): void {
        foreach ([null, '', 'move', 'CREATE', ['create']] as $a) { $this->assertFalse($this->ok($this->create(['modern_action' => $a])), json_encode($a)); }
        $p = $this->create(); unset($p['modern_action']); $this->assertFalse($this->ok($p));
    }

    public function testEachRequiredFieldIsRequired(): void {
        foreach (['modern_name', 'modern_address', 'modern_replyto', 'imap_server_id', 'modern_smtp'] as $k) {
            $p = $this->create(); unset($p[$k]);
            $this->assertFalse($this->ok($p), "missing $k");
        }
        $this->assertFalse($this->ok(['modern_action' => 'edit'] + $this->create()), 'edit needs the profile');
    }

    public function testBadFields(): void {
        $bad = [
            'modern_name' => ['', '   ', str_repeat('a', 201), "a\nb", "a\x00b", ['x'], "\xff\xfe"],
            'modern_address' => ['', 'ab', 'no-at', 'a@b', 'a b@example.test', str_repeat('a', 320) . '@example.test', "a@example.test\n"],
            'modern_replyto' => ['', 'x', 'a@b', "r@example.test\r\nBcc: x@example.test"],
            'imap_server_id' => ['', 'a b', '../x', str_repeat('a', 65)],
            'modern_smtp' => ['', 'a|b', 'a/b'],
            'modern_remark' => [str_repeat('a', 1001), "a\x07b", ['x']],
        ];
        foreach ($bad as $k => $values) {
            foreach ($values as $v) { $this->assertFalse($this->ok($this->create([$k => $v])), $k . ' = ' . json_encode($v)); }
        }
    }

    public function testDeleteAndDefaultCarryOnlyTheProfile(): void {
        foreach (['delete', 'default'] as $a) {
            $base = ['modern_action' => $a, 'modern_profile' => 'abc'];
            foreach (['modern_name' => 'x', 'modern_sig' => 'x', 'modern_address' => 'a@example.test', 'imap_server_id' => 'i', 'modern_format' => 'text'] as $k => $v) {
                $this->assertFalse($this->ok($base + [$k => $v]), "$a with $k");
            }
            $this->assertFalse($this->ok(['modern_action' => $a]), "$a without profile");
            foreach (['', 'a b', '../x', str_repeat('a', 65), ['x']] as $v) { $this->assertFalse($this->ok(['modern_profile' => $v] + $base), "$a profile " . json_encode($v)); }
        }
    }

    public function testCreateRefusesAProfileAndNeverTakesUserServerOrSignature(): void {
        $this->assertFalse($this->ok($this->create(['modern_profile' => 'abc'])));
        foreach (['modern_sig' => 'x', 'modern_format' => 'text', 'user' => 'u', 'server' => 's', 'modern_default' => '1'] as $k => $v) {
            if (in_array($k, ['modern_sig', 'modern_format'], true)) { $this->assertFalse($this->ok($this->create([$k => $v])), $k); }
        }
        $this->assertFalse($this->ok(['modern_action' => 'edit', 'modern_profile' => 'abc', 'modern_sig' => 'x'] + $this->create()));
    }

    public function testRowIsAnAllowListAndNeverCarriesTheStoredRecord(): void {
        $p = ['id' => 'p1', 'name' => 'Emma', 'address' => 'emma@example.test', 'replyto' => '', 'rmk' => 'r', 'smtp_id' => 'smtp1', 'type' => 'imap',
              'user' => 'emma@example.test', 'server' => 'imap.example.test', 'pass' => 'secret', 'imap_connect_details' => ['x'], 'refresh_token' => 't',
              'sig' => '', 'default' => true, 'autocreate' => true];
        $row = modern_identity_row($p, fn ($u, $s) => 'imap1', null, true);
        $this->assertEqualsCanonicalizing(['name', 'address', 'replyto', 'remark', 'smtp', 'account', 'default', 'locked', 'profile_id', 'sig_kind', 'sig_html', 'sig_text'], array_keys($row));
        $this->assertStringNotContainsString('secret', json_encode($row));
        $this->assertStringNotContainsString('example.test', json_encode(array_diff_key($row, ['address' => 1])), 'no host or user in the row');
        $this->assertSame('imap1', $row['account']);
        $this->assertTrue($row['locked']);
    }
}
