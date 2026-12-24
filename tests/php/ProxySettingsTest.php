<?php
use PHPUnit\Framework\TestCase;

final class ProxySettingsTest extends TestCase {
    public function testImageSourcesBecomeTokensAndUrlsStayServerSide(): void {
        $html = '<p><img src="https://t.example/a.png?x=1&amp;y=2"><img SRC=\'//cdn.example/b.gif\'>'
              . '<img src="data:image/png;base64,AA"><td background="http://x.example/bg.jpg"></p>';
        $out = modern_block_remote_resources($html, $n, $urls);
        $this->assertSame(3, $n);
        $this->assertSame(['https://t.example/a.png?x=1&y=2', 'https://cdn.example/b.gif'], $urls);
        $this->assertStringContainsString('data-src="modern:0"', $out);
        $this->assertStringContainsString('data-src="modern:1"', $out);
        $this->assertStringNotContainsString('t.example', $out, 'address never reaches the client as a src');
        $this->assertStringContainsString('src="data:image/png;base64,AA"', $out, 'inline data images untouched');
    }

    public function testUrlShapes(): void {
        foreach (['https://a.example/x.png', 'http://a.example:80/x', 'https://a.example:443/'] as $ok) { $this->assertTrue(modern_image_url_ok($ok), $ok); }
        foreach (['ftp://a.example/x', 'file:///etc/passwd', 'https://u:p@a.example/', 'https://a.example:8080/', 'gopher://a', 'https:///x', 'javascript:alert(1)', 'https://a b/', str_repeat('a', 3000)] as $bad) {
            $this->assertFalse(modern_image_url_ok($bad), $bad);
        }
    }

    public function testOnlyPublicAddresses(): void {
        foreach (['93.184.216.34', '8.8.8.8'] as $ok) { $this->assertTrue(modern_ip_public($ok), $ok); }
        foreach (['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '100.127.255.1',
                  '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1',
                  '2606:2800:220:1:248:1893:25c8:1946', '0064:ff9b::a00:1', '2002:a00:1::', '::10.0.0.1', '198.18.0.1', 'localhost', '', '1.2.3'] as $bad) {
            $this->assertFalse(modern_ip_public($bad), $bad);
        }
    }

    public function testFetchRefusesInternalTargetsWithoutConnecting(): void {
        foreach (['http://127.0.0.1/x.png', 'http://[::1]/x.png', 'http://169.254.169.254/latest/meta-data/', 'http://localhost/x.png', 'http://10.0.0.1/a.gif'] as $u) {
            $this->assertNull(modern_image_fetch($u), $u);
        }
    }

    public function testSniffAcceptsRasterOnly(): void {
        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
        $this->assertSame('image/png', modern_image_sniff($png));
        $this->assertNull(modern_image_sniff('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'));
        $this->assertNull(modern_image_sniff('<html>not an image</html>'));
        $this->assertNull(modern_image_sniff(''));
    }

    public function testSettingsShapes(): void {
        $this->assertSame(['account_order' => ['work', 'personal']], modern_parse_settings('{"account_order":["work","personal"]}'));
        $this->assertSame(['image_senders' => ['a@b.example']], modern_parse_settings('{"image_senders":["A@B.example","a@b.example"]}'));
        foreach (['', 'x', '[]', '{}', '{"other":1}', '{"account_order":["a","a"]}', '{"account_order":["<x>"]}', '{"account_order":{"a":"b"}}',
                  '{"image_senders":["not an address"]}', '{"image_senders":"a@b.example"}', '{"account_order":["a"],"admin":true}'] as $bad) {
            $this->assertNull(modern_parse_settings($bad), $bad);
        }
        $this->assertTrue(modern_valid_args([], 'ajax_modern_settings'));
        $this->assertFalse(modern_valid_args(['modern_settings' => '{"x":1}'], 'ajax_modern_settings'));
        $this->assertFalse(modern_valid_args(['imap_server_id' => 'work', 'imap_msg_uid' => '1', 'folder' => '494e424f58'], 'ajax_modern_images'), 'images need read-only fetch');
    }

    public function testFavorites(): void {
        $this->assertSame(['favorites' => ['a:6162', 'acc_1:616263']], modern_parse_settings('{"favorites":["a:6162","acc_1:616263"]}'));
        $this->assertSame(['favorites' => [str_repeat('a', 64) . ':' . str_repeat('ab', 500)]], modern_parse_settings('{"favorites":["' . str_repeat('a', 64) . ':' . str_repeat('ab', 500) . '"]}'));
        $many = [];
        for ($i = 0; $i < 50; $i++) { $many[] = 'a' . $i . ':6162'; }
        $this->assertSame($many, modern_parse_settings(json_encode(['favorites' => $many]))['favorites']);
        foreach (['{"favorites":["a.b:6162"]}', '{"favorites":["a:616"]}', '{"favorites":["a:6162F"]}', '{"favorites":["a:6162","a:6162"]}', '{"favorites":{"a":"6162"}}', '{"favorites":["a"]}', '{"favorites":["a:6162\\n"]}', '{"favorites":"a:6162"}',
                  '{"favorites":["' . str_repeat('a', 64) . ':' . str_repeat('ab', 500) . 'a"]}', '{"account_order":["a"],"favorites":["a"]}'] as $bad) {
            $this->assertNull(modern_parse_settings($bad), $bad);
        }
    }

    public function testAccountOrder(): void {
        $acc = [['id' => 'a'], ['id' => 'b'], ['id' => 'c'], ['id' => 'd']];
        $ids = fn($l) => array_column($l, 'id');
        $this->assertSame(['c', 'a', 'b', 'd'], $ids(modern_order_accounts($acc, ['c', 'gone', 'a'])));
        $this->assertSame(['a', 'b', 'c', 'd'], $ids(modern_order_accounts($acc, [])));
        $this->assertSame(['a', 'b', 'c', 'd'], $ids(modern_order_accounts($acc, 'junk')));
    }
}
