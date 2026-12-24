<?php

declare(strict_types=1);

use PHPUnit\Framework\TestCase;

require_once __DIR__ . '/../../modules/api_json/functions.php';

final class PreviewTest extends TestCase
{
    /* ---------- modern_clean_preview ---------- */

    public function testCleanKeepsReadableText(): void
    {
        $this->assertSame('Plain text here', modern_clean_preview("Plain\r\ntext \u{ad}here\u{200b}"));
        $this->assertSame('Assunto com acentos ção', modern_clean_preview('Assunto com acentos ção'));
    }

    public function testCleanDropsDashRows(): void
    {
        $this->assertSame('Forwarded message', modern_clean_preview('---------- Forwarded message ----------'));
        $this->assertNull(modern_clean_preview('----- ----- ----- -----'));
        $this->assertNull(modern_clean_preview('____'));
    }

    public function testCleanDropsLongAddressesInBrackets(): void
    {
        $url = 'https://example.test/' . str_repeat('a', 40) . '/page?query=1';
        $this->assertSame('See', modern_clean_preview("See <$url>"));
        $this->assertSame('Read this https://sho.example/x now', modern_clean_preview('Read this https://sho.example/x now'), 'short addresses stay');
    }

    public function testCleanReturnsNullForHtmlTagsAndEmptyText(): void
    {
        $this->assertNull(modern_clean_preview('<html><body style="color:red">Hi<br>there</body></html>'));
        $this->assertNull(modern_clean_preview('<!doctype html>'));
        $this->assertNull(modern_clean_preview(''));
        $this->assertNull(modern_clean_preview('   '));
        $this->assertNull(modern_clean_preview('...'));
    }

    /* ---------- modern_parse_preview_rows (server PREVIEW) ---------- */

    public function testPreviewRowsDropUnreadableValues(): void
    {
        $rows = [
            // Cypht's parser drops an empty item, so the token after PREVIEW is the closing ')'.
            ['*', '1', 'FETCH', '(', 'UID', '305', 'PREVIEW', ')'],
            ['*', '2', 'FETCH', '(', 'UID', '306', 'PREVIEW', 'NIL', ')'],
            ['*', '3', 'FETCH', '(', 'PREVIEW', '<html><body>Hi</body></html>', 'UID', '307', ')'],
            ['*', '4', 'FETCH', '(', 'UID', '308', 'PREVIEW', "Real text here\r\n", ')'],
        ];
        $this->assertSame(['308' => 'Real text here'], modern_parse_preview_rows($rows));
    }

    /* ---------- modern_body_preview ---------- */

    private static function msg(string $ctype, string $enc, string $body): array
    {
        $h = "Content-Type: $ctype\r\n";
        if ($enc !== '') { $h .= "Content-Transfer-Encoding: $enc\r\n"; }
        return [$h . "\r\n", $body];
    }

    public function testPlainPart(): void
    {
        list($h, $b) = self::msg('text/plain; charset="utf-8"', '7bit', "The meeting notes are attached for review.\r\n");
        $this->assertSame('The meeting notes are attached for review.', modern_body_preview($h, $b));
    }

    public function testEmptyTextYieldsEmptyString(): void
    {
        list($h, $b) = self::msg('text/plain; charset="utf-8"', '7bit', "\r\n");
        $this->assertSame('', modern_body_preview($h, $b));
    }

    public function testQuotedPrintableIso8859_1(): void
    {
        list($h, $b) = self::msg('text/plain; charset=iso-8859-1', 'quoted-printable', "caf=E9 na manh=E3\r\n");
        $this->assertSame('café na manhã', modern_body_preview($h, $b));
    }

    public function testBase64Utf8CutInTheMiddle(): void
    {
        $cut = substr(base64_encode('Olá, tudo bem com você?'), 0, 13);
        list($h, $b) = self::msg('text/plain; charset="utf-8"', 'base64', $cut);
        $this->assertSame('Olá, tud', modern_body_preview($h, $b), 'a cut-off tail decodes to the readable prefix');
    }

    public function testUnknownCharsetIsTreatedAsUtf8(): void
    {
        list($h, $b) = self::msg('text/plain; charset=x-made-up-charset', '7bit', 'Just text');
        $this->assertSame('Just text', modern_body_preview($h, $b));
    }

    public function testHtmlBodyStripsStyleAndCutOffTags(): void
    {
        $css = str_repeat('.x{margin:0;padding:0;color:red;}', 20);
        list($h, $b) = self::msg('text/html; charset="utf-8"', '7bit', "<html><head><style>$css</style></head><body><p>Hello there</p></body></html>");
        $this->assertSame('Hello there', modern_body_preview($h, $b), 'a long style block is dropped');
        list($h, $b) = self::msg('text/html; charset="utf-8"', '7bit', "<p>Hi</p><style>$css");
        $this->assertSame('Hi', modern_body_preview($h, $b), 'a style whose closing tag is cut off is dropped');
        list($h, $b) = self::msg('text/html; charset="utf-8"', '7bit', '<p>Hi</p><sty');
        $this->assertSame('Hi', modern_body_preview($h, $b), 'a cut-off last tag is dropped');
    }

    public function testPlainTextWithTagsLosesTheTags(): void
    {
        list($h, $b) = self::msg('text/plain; charset="utf-8"', '7bit', "Reply below the line <a href=\"https://x.example\">link</a> end\r\n");
        $this->assertSame('Reply below the line link end', modern_body_preview($h, $b));
    }

    public function testMultipartAlternativePrefersPlain(): void
    {
        $alt = "--bound\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlain first\r\n--bound\r\n"
            . "Content-Type: text/html; charset=utf-8\r\n\r\n<p>Html second</p>\r\n--bound--\r\n";
        list($h, $b) = self::msg('multipart/alternative; boundary=bound', '', $alt);
        $this->assertSame('Plain first', modern_body_preview($h, $b));
    }

    public function testMultipartMixedSkipsAttachmentAndFallsBackToHtml(): void
    {
        $mixed = "--bound\r\nContent-Type: application/pdf; name=f.pdf\r\nContent-Disposition: attachment; filename=f.pdf\r\n\r\n%PDF-1.4 bytes\r\n--bound\r\n"
            . "Content-Type: multipart/alternative; boundary=inner\r\n\r\n--inner\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Inner html</p>\r\n--inner--\r\n--bound--\r\n";
        list($h, $b) = self::msg('multipart/mixed; boundary=bound', '', $mixed);
        $this->assertSame('Inner html', modern_body_preview($h, $b));
    }

    /* ---------- modern_parse_body_rows (the BODY.PEEK reply) ---------- */

    public function testParseBodyRowsFixture(): void
    {
        $rows = [
            ['*', '1', 'FETCH', '(', 'UID', '305', 'BODY[HEADER.FIELDS', '(', 'CONTENT-TYPE', 'CONTENT-TRANSFER-ENCODING', ')', ']',
                "Content-Type: text/plain; charset=\"utf-8\"\r\nContent-Transfer-Encoding: 7bit\r\n\r\n", 'BODY[TEXT', ']', '<0>',
                "The meeting notes are attached for review.\r\n", ')'],
            ['A8', 'OK', 'Fetch', 'completed', '(', '0.001', '+', '0.000', 'secs', ')', '.'],
        ];
        $this->assertSame(['305' => 'The meeting notes are attached for review.'], modern_parse_body_rows($rows));
    }

    public function testParseBodyRowsSwappedItemOrder(): void
    {
        $rows = [['*', '1', 'FETCH', '(', 'BODY[TEXT', ']', '<0>', "Second text\r\n", 'UID', '77', 'BODY[HEADER.FIELDS', '(', 'CONTENT-TYPE', ')', ']',
            "Content-Type: text/plain\r\n\r\n", ')']];
        $this->assertSame(['77' => 'Second text'], modern_parse_body_rows($rows));
    }

    public function testParseBodyRowsEmptyOrMissingItemsStillGetAnEntry(): void
    {
        // The text item is missing entirely from the row; the header item present but empty text.
        $rows = [
            ['*', '2', 'FETCH', '(', 'UID', '11', 'BODY[HEADER.FIELDS', '(', 'CONTENT-TYPE', ')', ']', "Content-Type: text/plain; charset=utf-8\r\n\r\n", ')'],
            ['*', '3', 'FETCH', '(', 'UID', '12', 'BODY[HEADER.FIELDS', '(', 'CONTENT-TYPE', ')', ']', "Content-Type: text/plain\r\n\r\n", 'BODY[TEXT', ']', '<0>', "\r\n", ')'],
        ];
        $this->assertSame(['11' => '', '12' => ''], modern_parse_body_rows($rows));
    }
}
