<?php
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../modules/api_json/functions.php';

/** The save return target is untrusted input that reaches a Location header; the landing redirect must stay narrow. */
final class LandTest extends TestCase {
    public static function goodTargets(): array {
        return array_map(fn ($v) => [$v], [
            '?page=modern', '?page=home', '?page=contacts', '?page=message_list&list_path=unread',
            '?page=message&uid=12&list_path=imap_6a1f_494e424f58&list_parent=combined_inbox',
            '?page=search&search_terms=a%40b.test&search_since=-1+week&list_page=2',
        ]);
    }

    #[DataProvider('goodTargets')]
    public function testSameAppQueriesAreKept(string $v): void {
        $this->assertSame($v, modern_return_target($v));
    }

    public static function hostileTargets(): array {
        return array_map(fn ($v) => [$v], [
            null, 12, ['?page=home'], '', 'home', '?list_path=unread', '?page=', '?page=Home',
            'https://evil.test/?page=home', '//evil.test', '/?page=home', '\\\\evil.test', 'javascript:alert(1)',
            '?page=home&next=https://evil.test', '?page=home&next=//evil.test', '?page=home&a=\\x', '?page=home#x',
            "?page=home\r\nSet-Cookie: a=1", "?page=home\n", "?page=home\0", '?page=home%0d%0aX:1', '?page=home&a=%00', '?page=home&a=%7F',
            '?page=save', '?page=save&x=1', '?page=logout', '?page=ajax_modern_save', '?page=ajax_imap_folder_expand',
            '?page=home&page=save', '?page=home&a[]=1', '?page=home&a=' . str_repeat('a', 1000),
        ]);
    }

    #[DataProvider('hostileTargets')]
    public function testAnythingElseBecomesTheNewInterface($v): void {
        $this->assertSame('?page=modern', modern_return_target($v));
    }

    public function testBareAddressLandsOnTheNewInterface(): void {
        $this->assertTrue(modern_lands_new('?page=modern', 'GET', 'HTTP', '/'));
        $this->assertTrue(modern_lands_new('?page=modern', 'GET', 'HTTP', '/mail/index.php'));
    }

    public static function leftAlone(): array {
        return [
            'other setting' => ['?page=message_list&list_path=unread', 'GET', 'HTTP', '/'],
            'no setting' => [null, 'GET', 'HTTP', '/'],
            'near miss' => ['?page=modern&x=1', 'GET', 'HTTP', '/'],
            'post' => ['?page=modern', 'POST', 'HTTP', '/'],
            'ajax' => ['?page=modern', 'GET', 'AJAX', '/'],
            'classic home' => ['?page=modern', 'GET', 'HTTP', '/?page=home'],
            'oauth return' => ['?page=modern', 'GET', 'HTTP', '/?code=abc&state=def'],
            'unknown query' => ['?page=modern', 'GET', 'HTTP', '/?x=1'],
            'no uri' => ['?page=modern', 'GET', 'HTTP', null],
        ];
    }

    #[DataProvider('leftAlone')]
    public function testEverythingElseIsLeftAlone($setting, $method, $type, $uri): void {
        $this->assertFalse(modern_lands_new($setting, $method, $type, $uri));
    }
}
