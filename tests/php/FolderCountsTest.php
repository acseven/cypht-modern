<?php

declare(strict_types=1);

use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../modules/api_json/functions.php';

/**
 * Fake of the pieces of Cypht's Hm_IMAP that modern_folder_counts uses, with upstream's
 * visibility (parse_status_response is protected there; the bound closure reaches it).
 */
final class FakeImapConnection {
    /** @var string[] */
    public array $commands = [];
    public int $reads = 0;
    /** @var array<int, array<int|string, mixed>> */
    public array $replies = [];

    public function utf7_encode($string) {
        return mb_convert_encoding((string) $string, 'UTF7-IMAP', 'UTF-8');
    }

    public function send_command($cmd): void {
        $this->commands[] = (string) $cmd;
    }

    public function get_response($allow_selected = false, $force = false): array {
        $this->reads++;
        return $this->replies;
    }

    protected function parse_status_response(array $rows): array {
        $out = [];
        foreach ($rows as $row) {
            foreach ($row as $token) {
                if (!is_array($token)) { continue; }
                for ($i = 0; $i + 1 < count($token); $i += 2) {
                    $out[mb_strtolower((string) $token[$i])] = $token[$i + 1];
                }
            }
        }
        return $out;
    }
}

final class FolderCountsTest extends TestCase {
    private function conn(array $replies): FakeImapConnection {
        $c = new FakeImapConnection();
        $c->replies = $replies;
        return $c;
    }

    public function testTwoFoldersAreOneRoundTrip(): void {
        $c = $this->conn([
            ['*', 'STATUS', 'INBOX', ['UNSEEN', 2, 'MESSAGES', 5]],
            ['*', 'STATUS', 'Archive', ['UNSEEN', 0, 'MESSAGES', 3]],
        ]);
        $out = modern_folder_counts($c, ['INBOX', 'Archive']);
        $this->assertSame(2, count($c->commands));
        $this->assertSame(1, $c->reads, 'one read collects every reply');
        $this->assertSame('STATUS "INBOX" (UNSEEN MESSAGES)' . "\r\n", $c->commands[0]);
        $this->assertSame('STATUS "Archive" (UNSEEN MESSAGES)' . "\r\n", $c->commands[1]);
        $this->assertSame(['unseen' => 2, 'messages' => 5], $out['INBOX']);
        $this->assertSame(['unseen' => 0, 'messages' => 3], $out['Archive']);
    }

    public function testRefusedFolderIsNeverSentAndLeftOut(): void {
        $c = $this->conn([['*', 'STATUS', 'INBOX', ['UNSEEN', 1, 'MESSAGES', 2]]]);
        $out = modern_folder_counts($c, ['bad"quote', 'INBOX']);
        $this->assertSame([0 => 'STATUS "INBOX" (UNSEEN MESSAGES)' . "\r\n"], array_map('strval', $c->commands));
        $this->assertSame(['INBOX' => ['unseen' => 1, 'messages' => 2]], $out);
    }

    public function testAccentedNameIsSentUtf7EncodedAndMappedBackToItsPath(): void {
        $c = $this->conn([['*', 'STATUS', mb_convert_encoding('Ümsätze', 'UTF7-IMAP', 'UTF-8'), ['UNSEEN', 4, 'MESSAGES', 9]]]);
        $out = modern_folder_counts($c, ['Ümsätze']);
        $this->assertSame('STATUS "' . mb_convert_encoding('Ümsätze', 'UTF7-IMAP', 'UTF-8') . '" (UNSEEN MESSAGES)' . "\r\n", $c->commands[0]);
        $this->assertSame(['Ümsätze' => ['unseen' => 4, 'messages' => 9]], $out);
    }

    public function testInboxMatchesAnyCaseAndStaysKeyedByPath(): void {
        $c = $this->conn([['*', 'STATUS', 'INBOX', ['UNSEEN', 3, 'MESSAGES', 9]]]);
        $out = modern_folder_counts($c, ['inbox']);
        $this->assertSame(['inbox' => ['unseen' => 3, 'messages' => 9]], $out);
    }

    public function testMissingValueBecomesNullNotFalse(): void {
        $c = $this->conn([['*', 'STATUS', 'INBOX', ['MESSAGES', 7]]]);
        $out = modern_folder_counts($c, ['INBOX']);
        $this->assertSame(['unseen' => null, 'messages' => 7], $out['INBOX']);
        $this->assertArrayNotHasKey(0, $out['INBOX']);
    }

    public function testNoSendableFolderSendsNothing(): void {
        $c = $this->conn([]);
        $this->assertSame([], modern_folder_counts($c, ["back\\slash", ""]));
        $this->assertSame([], $c->commands);
        $this->assertSame(0, $c->reads);
    }
}
