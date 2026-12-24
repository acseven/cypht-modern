<?php
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../modules/api_json/functions.php';

/** When remote images may load by themselves: only the receiving server's own dmarc=pass counts. */
final class SenderVerifiedTest extends TestCase {
    private const PASS = 'mx.example.net; spf=pass smtp.mailfrom=a@bank.example; dmarc=pass header.from=bank.example';

    private function check($auth, $from = 'Bank <a@bank.example>', $trusted = 'mx.example.net', $shown = 'a@bank.example') {
        return modern_sender_verified(['Authentication-Results' => $auth, 'From' => $from], $trusted, $shown);
    }

    public function testPass() {
        $this->assertTrue($this->check(self::PASS));
        $this->assertTrue($this->check("MX.Example.NET 1;\r\n dmarc = pass (p=REJECT (sp=NONE)) header.from=BANK.example;", 'A@Bank.Example', ' other.example , mx.example.net'));
        $this->assertTrue($this->check(self::PASS, '"Bank, Inc. <x@evil.example>" <a@bank.example>'));
        $this->assertTrue($this->check([self::PASS, 'mx.example.net; dmarc=fail header.from=bank.example']), 'lower headers are ignored');
    }

    public function testFail() {
        $this->assertFalse($this->check('mx.example.net; dmarc=fail header.from=bank.example'));
        $this->assertFalse($this->check('mx.example.net; dmarc=passed header.from=bank.example'));
        $this->assertFalse($this->check('mx.example.net; spf=pass header.from=bank.example'));
        $this->assertFalse($this->check('mx.example.net; dmarc=pass'));
        $this->assertFalse($this->check('mx.example.net 2; dmarc=pass header.from=bank.example'));
        $this->assertFalse(modern_sender_verified(['From' => 'a@bank.example'], 'mx.example.net', 'a@bank.example'));
    }

    public function testNoList() {
        $this->assertFalse($this->check(self::PASS, 'a@bank.example', ''));
        $this->assertFalse($this->check(self::PASS, 'a@bank.example', ' , '));
    }

    public function testWrongId() {
        foreach (['mx.evil.example', 'mx.example.net.evil.example', 'evil-mx.example.net', 'example.net', '"mx.example.net"'] as $id) {
            $this->assertFalse($this->check("$id; dmarc=pass header.from=bank.example"), $id);
        }
    }

    public function testTrustedIdOnlyInALowerHeader() {
        $this->assertFalse($this->check(['mx.evil.example; dmarc=pass header.from=bank.example', self::PASS]));
        $this->assertFalse(modern_sender_verified(['authentication-results' => 'mx.evil.example; none', 'Authentication-Results' => self::PASS,
            'From' => 'a@bank.example'], 'mx.example.net', 'a@bank.example'), 'names differ only by case');
    }

    public function testCommentsAndQuotedStringsSupplyNothing() {
        foreach ([
            'mx.example.net; spf=pass (; dmarc=pass header.from=bank.example)',
            'mx.example.net; spf=pass reason="; dmarc=pass header.from=bank.example"',
            'mx.example.net; spf=pass reason="a\"; dmarc=pass header.from=bank.example"',
            'mx.example.net; spf=pass (\); dmarc=pass header.from=bank.example)',
            'mx.example.net (; dmarc=pass header.from=bank.example',
            'mx.example.net; dmarc=pass header.from=bank.example)',
            'mx.example.net; dmarc=pass header.from="bank.example"',
            'mx.example.net; dmarc=fail (dmarc=pass) header.from=bank.example',
        ] as $auth) {
            $this->assertFalse($this->check($auth), $auth);
        }
    }

    public function testDomainMustMatchExactly() {
        foreach (['evil.example', 'bank.example.evil.example', 'evilbank.example', 'sub.bank.example', 'example', 'bank.example.'] as $d) {
            $this->assertFalse($this->check("mx.example.net; dmarc=pass header.from=$d"), $d);
        }
        $this->assertFalse($this->check('mx.example.net; dmarc=pass header.from=bank.example header.from=evil.example'));
    }

    public function testDuplicateOrAmbiguousFrom() {
        foreach ([['a@bank.example', 'a@bank.example'], 'a@bank.example, b@evil.example', 'a@bank.example <a@bank.example>',
            '<b@evil.example> <a@bank.example>', 'a@bank.example (x)', 'group: a@bank.example;', ''] as $from) {
            $this->assertFalse($this->check(self::PASS, $from), json_encode($from));
        }
        $this->assertFalse(modern_sender_verified(['Authentication-Results' => self::PASS, 'From' => 'a@bank.example', 'from' => 'a@bank.example'],
            'mx.example.net', 'a@bank.example'));
        $this->assertFalse($this->check(self::PASS, 'a@bank.example', 'mx.example.net', 'b@bank.example'), 'not the address shown');
    }

    public function testDuplicateDmarc() {
        $this->assertFalse($this->check(self::PASS . '; dmarc=pass header.from=bank.example'));
        $this->assertFalse($this->check(self::PASS . '; dmarc=fail header.from=bank.example'));
        $this->assertFalse($this->check('mx.example.net; dmarc=pass header.from=bank.example dmarc=fail'));
    }
}
