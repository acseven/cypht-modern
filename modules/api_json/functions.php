<?php

/**
 * Pure functions that turn Cypht handler data into the JSON contract of the Modern client.
 * No I/O, no globals: everything here is unit tested (tests/php/FunctionsTest.php).
 *
 * Contract version: bump MODERN_API_VERSION on any breaking change to these shapes.
 */

if (!defined('MODERN_API_VERSION')) {
    define('MODERN_API_VERSION', 1);
}

if (!function_exists('modern_str')) {
/** Force a value to a valid UTF-8 string (invalid bytes replaced). */
function modern_str($v, $max = 2000) {
    if (is_array($v) || is_object($v) || $v === null) {
        return '';
    }
    $s = (string) $v;
    if (!mb_check_encoding($s, 'UTF-8')) {
        $s = mb_convert_encoding($s, 'UTF-8', 'UTF-8');
    }
    // strip control chars except tab/newline
    $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $s);
    return mb_substr($s, 0, $max);
}}

if (!function_exists('modern_decode_header')) {
/** Decode an RFC 2047 encoded header to UTF-8. */
function modern_decode_header($v) {
    $s = trim(modern_str($v, 4000));
    if ($s === '' || strpos($s, '=?') === false) {
        return $s;
    }
    $prev = mb_internal_encoding();
    mb_internal_encoding('UTF-8');
    $decoded = @mb_decode_mimeheader($s);
    mb_internal_encoding($prev);
    return trim(modern_str($decoded, 4000));
}}

if (!function_exists('modern_auth_tokens')) {
/**
 * A header value with comments removed and quoted strings replaced by a lone `"`, so nothing inside
 * either can pass as a result. Null when a comment or quote is unbalanced.
 */
function modern_auth_tokens($s) {
    $out = '';
    $depth = 0;
    $quoted = false;
    for ($i = 0, $n = strlen($s); $i < $n; $i++) {
        $c = $s[$i];
        if (($depth || $quoted) && $c === '\\') { $i++; continue; }
        if ($quoted) { $quoted = $c !== '"'; continue; }
        if ($c === '(') { if (!$depth++) { $out .= ' '; } continue; }
        if ($depth) { if ($c === ')') { $depth--; } continue; }
        if ($c === ')') { return null; }
        if ($c === '"') { $quoted = true; $out .= ' " '; continue; }
        $out .= $c;
    }
    return $depth || $quoted ? null : $out;
}}

if (!function_exists('modern_sender_verified')) {
/**
 * Whether the receiving mail server vouches for the From address: the topmost Authentication-Results
 * header carries a trusted authserv-id, one dmarc result, `pass`, and a header.from equal to the
 * domain of the one From address. Anything else is false.
 * @param array $raw undecoded headers as Cypht returns them: name (as written) => value, or values in
 *                   message order when a name repeats. Encoded words must not be decoded first: the
 *                   sender's text could then turn into quotes or results.
 * @param string $trusted comma-separated authserv-ids
 * @param string $shown the From address the client is given
 */
function modern_sender_verified(array $raw, $trusted, $shown) {
    $ids = array_filter(array_map('trim', explode(',', strtolower((string) $trusted))), 'strlen');
    $from = [];
    $auth = [];
    foreach ($raw as $name => $values) {
        $name = strtolower(trim((string) $name));
        if ($name === 'from') { $from = array_merge($from, (array) $values); }
        // Names are in order of first appearance, so the first match holds the topmost header.
        if ($name === 'authentication-results') { $auth = array_merge($auth, (array) $values); }
    }
    if (!$ids || !$auth || count($from) !== 1) { return false; }

    // One plain mailbox, `a@b` or `name <a@b>`: stricter than the parser used for display.
    $addr = '[^\s<>@,;:()"\\\\\[\]]+@[A-Za-z0-9.-]+';
    $phrase = '(?:"(?:\\\\.|[^"\\\\])*"|[^"<>@,;:()\\\\\[\]])*';
    if (!preg_match('/^\s*(?:' . $phrase . '<(' . $addr . ')>|(' . $addr . '))\s*$/D', (string) $from[0], $m)) { return false; }
    $email = strtolower(($m[1] ?? '') !== '' ? $m[1] : $m[2]);
    if ($email !== strtolower((string) $shown)) { return false; }
    $domain = substr($email, strrpos($email, '@') + 1);

    $clean = modern_auth_tokens((string) $auth[0]);
    if ($clean === null) { return false; }
    $parts = explode(';', strtolower($clean));
    $head = preg_split('/\s+/', array_shift($parts), -1, PREG_SPLIT_NO_EMPTY);
    if (!$head || !in_array($head[0], $ids, true) || count($head) > 2 || (isset($head[1]) && $head[1] !== '1')) { return false; }

    $results = 0;
    $pass = false;
    foreach ($parts as $part) {
        $tokens = preg_split('/\s+/', preg_replace('~\s*([=/])\s*~', '$1', $part), -1, PREG_SPLIT_NO_EMPTY);
        $found = count(preg_grep('~^dmarc(/\d+)?=~', $tokens));
        if (!$found) { continue; }
        $results += $found;
        $pass = preg_match('~^dmarc(/1)?=pass$~D', $tokens[0]) === 1
            && array_values(preg_grep('~^header\.from=~', $tokens)) === ['header.from=' . $domain];
    }
    return $results === 1 && $pass;
}}

if (!function_exists('modern_parse_address')) {
/**
 * Parse one address like `"Name" <a@b>`, `Name <a@b>` or `a@b`.
 * @return array{name:string,email:string}
 */
function modern_parse_address($raw) {
    $s = trim(modern_decode_header($raw));
    if ($s === '') {
        return ['name' => '', 'email' => ''];
    }
    if (preg_match('/^(.*)<([^<>]+)>\s*$/u', $s, $m)) {
        $name = trim($m[1], " \t\"'");
        $email = trim($m[2]);
    } else {
        $name = '';
        $email = $s;
    }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        // keep what we have as a display name, but never claim it is an address
        if ($name === '') {
            $name = $email;
        }
        $email = '';
    }
    return ['name' => modern_str($name, 200), 'email' => modern_str(mb_strtolower($email), 320)];
}}

if (!function_exists('modern_parse_address_list')) {
/** Split a header with several addresses, respecting quoted commas. */
function modern_parse_address_list($raw, $limit = 50) {
    $s = modern_decode_header($raw);
    $out = [];
    $buf = '';
    $quoted = false;
    $angle = false;
    $len = mb_strlen($s);
    for ($i = 0; $i < $len; $i++) {
        $c = mb_substr($s, $i, 1);
        if ($c === '"') { $quoted = !$quoted; }
        if ($c === '<') { $angle = true; }
        if ($c === '>') { $angle = false; }
        if ($c === ',' && !$quoted && !$angle) {
            $out[] = $buf;
            $buf = '';
            continue;
        }
        $buf .= $c;
    }
    $out[] = $buf;
    $res = [];
    foreach ($out as $a) {
        $p = modern_parse_address($a);
        if ($p['email'] !== '' || $p['name'] !== '') {
            $res[] = $p;
        }
        if (count($res) >= $limit) { break; }
    }
    return $res;
}}

if (!function_exists('modern_iso_date')) {
/**
 * Best date for a message as ISO 8601 UTC: the server's INTERNALDATE (arrival),
 * then the Date header. Cypht's `timestamp` list field is NOT the message date,
 * so it is only a last resort.
 */
function modern_iso_date($internal, $header_date, $timestamp = null) {
    foreach ([$internal, $header_date] as $d) {
        $d = trim(modern_str($d, 100));
        if ($d === '') { continue; }
        $ts = strtotime($d);
        if ($ts !== false && $ts > 0) {
            return gmdate('Y-m-d\TH:i:s\Z', $ts);
        }
    }
    if (is_numeric($timestamp) && (int) $timestamp > 0) {
        return gmdate('Y-m-d\TH:i:s\Z', (int) $timestamp);
    }
    return null;
}}

if (!function_exists('modern_flags')) {
/** Turn an IMAP flag string into booleans. */
function modern_flags($flags) {
    $f = is_array($flags) ? implode(' ', $flags) : modern_str($flags, 500);
    $has = function ($name) use ($f) {
        // Cypht concatenates flags without separators ("\\Flagged\\Seen", "\\Seen$label1"), servers may use spaces.
        // "\\Seenurgent" stays ambiguous: lists pass the server's own flags (modern_fetch_extras) instead.
        return (bool) preg_match('/\\\\' . $name . '(?![a-z])/i', $f);
    };
    return [
        'unread' => !$has('Seen'),
        'flagged' => $has('Flagged'),
        'answered' => $has('Answered'),
        'draft' => $has('Draft'),
    ];
}}

if (!function_exists('modern_message_id')) {
/** Stable client id: account, folder (hex, as Cypht uses) and UID. */
function modern_message_id($server_id, $folder_hex, $uid) {
    return modern_str($server_id, 64) . ':' . modern_str($folder_hex, 512) . ':' . modern_str($uid, 32);
}}

if (!function_exists('modern_normalize_list_message')) {
/**
 * One message row for the list.
 * @param array $m one entry of Cypht's imap_message_list_data
 */
function modern_normalize_list_message(array $m) {
    $server_id = modern_str($m['server_id'] ?? '', 64);
    $folder = modern_str($m['folder'] ?? '', 512);
    $uid = modern_str($m['uid'] ?? '', 32);
    $ctype = mb_strtolower(trim(modern_str($m['content-type'] ?? ($m['content_type'] ?? ''), 200)));
    $flags = modern_flags($m['flags'] ?? '');
    $prio = (int) preg_replace('/\D.*$/', '', trim(modern_str($m['x-priority'] ?? ($m['x_priority'] ?? ''), 10)));
    return [
        'id' => modern_message_id($server_id, $folder, $uid),
        'account' => $server_id,
        'folder' => $folder,
        'uid' => $uid,
        'from' => modern_parse_address($m['from'] ?? ''),
        'to' => modern_parse_address_list($m['to'] ?? '', 10),
        'subject' => modern_decode_header($m['subject'] ?? ''),
        'date' => modern_iso_date($m['internal_date'] ?? '', $m['date'] ?? '', $m['timestamp'] ?? null),
        'preview' => modern_clean_preview((string) ($m['preview_msg'] ?? '')),
        'size' => max(0, (int) ($m['size'] ?? 0)),
        'unread' => $flags['unread'],
        'flagged' => $flags['flagged'],
        'answered' => $flags['answered'],
        'draft' => $flags['draft'],
        'has_attachment' => strpos($ctype, 'multipart/mixed') === 0,
        'important' => $prio > 0 && $prio <= 2,
        'message_id' => trim(modern_str($m['message_id'] ?? '', 998)),
        'in_reply_to' => trim(modern_str($m['in_reply_to'] ?? '', 998)),
    ];
}}

if (!function_exists('modern_sort_messages')) {
/** Newest first across all accounts; ties broken by id so the order is stable. */
function modern_sort_messages(array $rows) {
    usort($rows, function ($a, $b) {
        $c = strcmp((string) ($b['date'] ?? ''), (string) ($a['date'] ?? ''));
        return $c !== 0 ? $c : strcmp($a['id'], $b['id']);
    });
    return $rows;
}}

if (!function_exists('modern_build_list')) {
/** Normalise, de-duplicate and sort a list response. */
function modern_build_list(array $raw, array $folder_status = []) {
    $rows = [];
    $seen = [];
    foreach ($raw as $m) {
        if (!is_array($m)) { continue; }
        $row = modern_normalize_list_message($m);
        if ($row['uid'] === '' || isset($seen[$row['id']])) { continue; }
        $seen[$row['id']] = true;
        $rows[] = $row;
    }
    return [
        'v' => MODERN_API_VERSION,
        'messages' => modern_sort_messages($rows),
        'count' => count($rows),
    ];
}}

if (!function_exists('modern_special_use')) {
/** Map IMAP special-use attributes (or well-known names) to a role. */
function modern_special_use($name, $attrs) {
    $a = mb_strtolower(is_array($attrs) ? implode(' ', $attrs) : modern_str($attrs, 500));
    foreach (['inbox', 'sent', 'drafts', 'trash', 'junk', 'archive', 'flagged', 'all'] as $role) {
        if (strpos($a, '\\' . $role) !== false) {
            return $role;
        }
    }
    $n = mb_strtolower(modern_str($name, 200));
    if ($n === 'inbox') { return 'inbox'; }
    return null;
}}

if (!function_exists('modern_build_folders')) {
/**
 * Folder tree for one account, shaped as the person sees it.
 * `parent`, `depth` and `path` stay the real server structure; `under` is the row a folder is shown
 * under (null at the top level) and `level` the number of rows above it. A top-level INBOX or
 * unselectable folder that holds special folders directly is a container: its direct children are
 * lifted to the top level, and a container other than INBOX ([Gmail] for example) is left out.
 * @param array $folders Cypht get_folders() result, keyed by folder path
 * @param array $status  path => ['unseen' => n, 'messages' => n]
 * @param array $roles   path => role, from SPECIAL-USE and the user's Cypht special-folder settings
 */
function modern_build_folders(array $folders, array $status = [], array $roles = []) {
    $rows = [];
    foreach ($folders as $key => $f) {
        if (!is_array($f)) { continue; }
        $path = modern_str($f['id'] ?? ($f['name'] ?? $key), 1000);
        if ($path === '') { continue; }
        $delim = modern_str($f['delim'] ?? '/', 4) ?: '/';
        $parts = explode($delim, $path);
        $st = $status[$path] ?? [];
        $rows[$path] = [
            'path' => $path,
            'path_hex' => bin2hex($path),
            // Cypht already decoded the folder name to UTF-8; a second UTF7-IMAP decode gave '??'.
            'name' => modern_str(end($parts), 200),
            'parent' => count($parts) > 1 ? implode($delim, array_slice($parts, 0, -1)) : null,
            'depth' => count($parts) - 1,
            'role' => $roles[$path] ?? modern_special_use(end($parts), is_string($f['special'] ?? null) ? $f['special'] : ''),
            'selectable' => empty($f['noselect']),
            'unread' => isset($st['unseen']) ? max(0, (int) $st['unseen']) : null,
            'total' => isset($st['messages']) ? max(0, (int) $st['messages']) : null,
            '_delim' => $delim,
        ];
    }
    $special = ['drafts', 'sent', 'archive', 'junk', 'trash', 'flagged', 'all'];
    $containers = [];
    foreach ($rows as $path => $row) {
        if ($row['depth'] !== 0 || ($row['selectable'] && strcasecmp($path, 'INBOX') !== 0)) { continue; }
        foreach ($rows as $child) {
            if ($child['parent'] === $path && in_array($child['role'], $special, true)) { $containers[$path] = true; break; }
        }
    }
    // `under`: the nearest ancestor that is shown (a lifted child of a container has none); a parent
    // missing from the list is stepped over, so the next one up counts.
    foreach ($rows as $path => $row) {
        $up = $row['parent'];
        while ($up !== null && (!isset($rows[$up]) || isset($containers[$up]))) {
            if (isset($rows[$up])) { $up = $rows[$up]['parent']; continue; }
            $pos = strrpos($up, $row['_delim']);
            $up = $pos === false ? null : substr($up, 0, $pos);
        }
        $rows[$path]['under'] = $up;
    }
    foreach (array_keys($containers) as $c) {
        if (strcasecmp($c, 'INBOX') !== 0) { unset($rows[$c]); }   // hidden container, its children stand alone
    }
    // Depth-first through the shown tree: top rows by role rank then name, rows below by name.
    // A sort of whole paths would land Projects-old between Projects and Projects/Phase 3.
    $rank = ['inbox' => 0, 'drafts' => 1, 'sent' => 2, 'flagged' => 3, 'archive' => 4, 'all' => 5, 'junk' => 6, 'trash' => 7];
    $kids = [];
    $top = [];
    foreach ($rows as $row) {
        $row['_r'] = $rank[$row['role'] ?? ''] ?? ((isset($containers[$row['parent'] ?? "\x00"]) && $row['under'] === null) ? 8 : 10);
        if ($row['under'] === null) { $top[] = $row; } else { $kids[$row['under']][] = $row; }
    }
    usort($top, fn ($a, $b) => [$a['_r'], mb_strtolower($a['name'])] <=> [$b['_r'], mb_strtolower($b['name'])]);
    foreach ($kids as &$list) { usort($list, fn ($a, $b) => mb_strtolower($a['name']) <=> mb_strtolower($b['name'])); }
    unset($list);
    $out = [];
    $emit = function (array $rows, int $level) use (&$emit, &$kids, &$out) {
        foreach ($rows as $row) {
            unset($row['_delim'], $row['_r']);
            $row['level'] = $level;
            $out[] = $row;
            if (isset($kids[$row['path']])) { $emit($kids[$row['path']], $level + 1); }
        }
    };
    $emit($top, 0);
    return $out;
}}

if (!function_exists('modern_build_account')) {
/** Public view of an account. Never includes passwords, tokens or server credentials. */
function modern_build_account($id, array $server, array $folders, $connected) {
    return [
        'id' => modern_str($id, 64),
        'name' => modern_str($server['name'] ?? '', 200),
        'address' => modern_str($server['user'] ?? '', 320),
        'type' => modern_str($server['type'] ?? 'imap', 16),
        'connected' => (bool) $connected,
        'folders' => $folders,
    ];
}}

if (!function_exists('modern_block_remote_resources')) {
/**
 * Stop remote resources loading. Image sources become a numbered token (data-src="modern:N", which
 * Cypht's purifier keeps) and their addresses are collected in $urls, so the server can fetch image N
 * later through the image proxy. Other remote attributes (srcset, background, poster) are dropped.
 * The client never receives the remote addresses.
 */
function modern_block_remote_resources($html, &$count, &$urls = null) {
    $count = 0;
    $urls = [];
    $html = preg_replace_callback(
        '/\s(src|srcset|background|poster)\s*=\s*("|\')\s*((?:https?:)?\/\/[^"\']*)\2/i',
        function ($m) use (&$count, &$urls) {
            $count++;
            if (strtolower($m[1]) === 'src') {
                $url = html_entity_decode(trim($m[3]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
                if (strpos($url, '//') === 0) { $url = 'https:' . $url; }
                $urls[] = $url;
                // A transparent pixel keeps the <img> valid for the purifier (which drops an img without src).
                return ' src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" data-src="modern:' . (count($urls) - 1) . '"';
            }
            return ' data-blocked-' . strtolower($m[1]) . '=' . $m[2] . $m[3] . $m[2];
        },
        $html
    );
    return $html;
}}

if (!function_exists('modern_image_url_ok')) {
/** Only plain http(s) URLs on default ports, no credentials, no IP-literal tricks beyond what DNS checks cover. */
function modern_image_url_ok($url) {
    if (!is_string($url) || strlen($url) > 2048) { return false; }
    $p = parse_url($url);
    if (!is_array($p) || !isset($p['scheme'], $p['host'])) { return false; }
    if (!in_array(strtolower($p['scheme']), ['http', 'https'], true)) { return false; }
    if (isset($p['user']) || isset($p['pass'])) { return false; }
    if (isset($p['port']) && !in_array((int) $p['port'], [80, 443], true)) { return false; }
    return preg_match('/^[a-z0-9.\-\[\]:]+$/i', $p['host']) === 1;
}}

if (!function_exists('modern_ip_public')) {
/** True only for globally routable IPv4 addresses. IPv6 is refused: too many spellings reach internal hosts. */
function modern_ip_public($ip) {
    if (!is_string($ip) || filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) { return false; }
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) { return false; }
    foreach (['100.64.', '0.', '192.0.0.', '198.18.', '198.19.'] as $bad) {
        if (strpos($ip, $bad) === 0) { return false; }
    }
    if (preg_match('/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./', $ip)) { return false; }
    return true;
}}

if (!function_exists('modern_image_sniff')) {
/** Accept only raster images we can verify by content: JPEG, PNG, GIF, WebP. Never SVG. Returns MIME or null. */
function modern_image_sniff($bytes) {
    if (!is_string($bytes) || $bytes === '' || !function_exists('getimagesizefromstring')) { return null; }
    $info = @getimagesizefromstring($bytes);
    if (!is_array($info) || empty($info['mime'])) { return null; }
    $ok = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!in_array($info['mime'], $ok, true)) { return null; }
    if (($info[0] ?? 0) < 1 || ($info[1] ?? 0) < 1 || $info[0] * $info[1] > 40000000) { return null; }
    return $info['mime'];
}}

if (!function_exists('modern_attr_filename')) {
/**
 * Find a file name in Cypht's part attributes. Handles both maps (['name' => 'a.pdf'])
 * and IMAP pair lists (['attachment' => ['filename', 'a.pdf']]).
 */
function modern_attr_filename($attrs, $depth = 0) {
    if (!is_array($attrs) || $depth > 4) { return ''; }
    $vals = array_values($attrs);
    for ($i = 0; $i + 1 < count($vals); $i++) {
        if (is_string($vals[$i]) && in_array(mb_strtolower($vals[$i]), ['filename', 'name', 'filename*', 'name*'], true) && is_string($vals[$i + 1])) {
            return $vals[$i + 1];
        }
    }
    foreach ($attrs as $k => $v) {
        if (is_string($k) && in_array(mb_strtolower($k), ['filename', 'name'], true) && is_string($v)) { return $v; }
        if (is_array($v)) {
            $n = modern_attr_filename($v, $depth + 1);
            if ($n !== '') { return $n; }
        }
    }
    return '';
}}

if (!function_exists('modern_collect_attachments')) {
/**
 * Walk a Cypht message structure and list the parts that are attachments.
 * `part` is Cypht's own part key, so downloads can use Cypht's existing handler.
 */
function modern_collect_attachments($struct, $depth = 0) {
    $out = [];
    if (!is_array($struct) || $depth > 20) { return $out; }
    foreach ($struct as $part_id => $part) {
        if (!is_array($part)) { continue; }
        $type = mb_strtolower(modern_str($part['type'] ?? '', 50));
        if ($type !== 'multipart') {
            $fa = is_array($part['file_attributes'] ?? null) ? $part['file_attributes'] : [];
            $disp = is_array($part['disposition'] ?? null) ? $part['disposition'] : [];
            $is_attachment = isset($fa['attachment']) || isset($disp['attachment']);
            $name = modern_attr_filename($fa) ?: modern_attr_filename($disp) ?: modern_attr_filename($part['attributes'] ?? []);
            if ($is_attachment || $name !== '') {
                $out[] = [
                    'part' => modern_str($part_id, 64),
                    'name' => modern_part_name($part),
                    'mime' => $type . '/' . mb_strtolower(modern_str($part['subtype'] ?? '', 50)),
                    'size' => max(0, (int) ($part['size'] ?? 0)),
                    'inline' => isset($fa['inline']) || isset($disp['inline']),
                ];
            }
        }
        if (isset($part['subs']) && is_array($part['subs'])) {
            $out = array_merge($out, modern_collect_attachments($part['subs'], $depth + 1));
        }
    }
    return $out;
}}

if (!function_exists('modern_role_map')) {
/**
 * path => role. User settings in Cypht win over the server's SPECIAL-USE flags,
 * so a folder the user mapped by hand keeps that meaning.
 * @param array $server_special role => path (from get_special_use_mailboxes)
 * @param array $user_special   role => path (from special_imap_folders[$server_id])
 */
function modern_role_map(array $server_special, array $user_special) {
    $allowed = ['sent', 'drafts', 'trash', 'junk', 'archive', 'flagged', 'all'];
    $map = [];
    foreach ([$server_special, $user_special] as $src) {
        foreach ($src as $role => $path) {
            $role = mb_strtolower((string) $role);
            if ($role === 'draft') { $role = 'drafts'; }   // Cypht's settings say "draft"
            if (!in_array($role, $allowed, true) || !is_string($path) || $path === '') { continue; }
            foreach (array_keys($map, $role, true) as $old) { unset($map[$old]); }
            $map[$path] = $role;
        }
    }
    return $map;
}}

if (!function_exists('modern_host_matches')) {
/** True when the host (and port, if both carry one) of $source_url equals $target_host. */
function modern_host_matches($source_url, $target_host) {
    if (!is_string($source_url) || !is_string($target_host) || $source_url === '' || $target_host === '') { return false; }
    $s = parse_url($source_url);
    $t = parse_url('//' . $target_host);
    if (!is_array($s) || !is_array($t) || empty($s['host']) || empty($t['host'])) { return false; }
    if (!in_array(mb_strtolower($s['scheme'] ?? ''), ['http', 'https'], true)) { return false; }
    if (mb_strtolower($s['host']) !== mb_strtolower($t['host'])) { return false; }
    if (isset($s['port'], $t['port'])) { return (int) $s['port'] === (int) $t['port']; }
    return true;
}}

if (!function_exists('modern_guard_check')) {
/**
 * Second line of defence for every ajax_modern_* request, on top of Cypht's own checks.
 * This requires all three on every call: POST, a valid page key, and a same-origin
 * Origin (or Referer when a proxy strips Origin).
 * @return string|null null when allowed, otherwise a short reason code
 */
function modern_guard_check($method, $has_key, $key_valid, $origin, $referer, $host) {
    if (mb_strtolower((string) $method) !== 'post') { return 'method'; }
    if (!$has_key || !$key_valid) { return 'key'; }
    $source = is_string($origin) && $origin !== '' && $origin !== 'null' ? $origin : $referer;
    if (!modern_host_matches($source, $host)) { return 'origin'; }
    return null;
}}

if (!function_exists('modern_block_address_ok')) {
/**
 * Block sender: only plain (atom-form) addresses are accepted.
 * Quoted local parts, quotes, backslashes, CR, LF, NUL and DEL are refused. The domain gets the same rule.
 * @param string $email the sender address, or "*@domain" for a domain block
 * @return bool
 */
function modern_block_address_ok($email) {
    return is_string($email) && preg_match("/^(?:\\*|[A-Za-z0-9!#$%&'*+\\/=?^_`{|}~.-]+)@[A-Za-z0-9.-]+\\z/", $email) === 1;
}}

if (!function_exists('modern_valid_args')) {
/**
 * Strict shape check for request parameters, applied before Cypht's handlers see them.
 * Cypht's own handlers can crash on malformed values (for example a non-hex folder),
 * so anything outside these shapes is refused up front.
 * @param array $post request POST data
 * @param string $page the page name; an ajax_modern_* page with no branch here is refused
 * @return bool
 */
function modern_valid_args(array $post, $page) {
    $hex = function ($v) { return is_string($v) && $v !== '' && strlen($v) <= 2000 && strlen($v) % 2 === 0 && ctype_xdigit($v); };
    $sid = function ($v) { return is_string($v) && preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $v) === 1; };
    if (in_array($page, ['ajax_modern_send', 'ajax_modern_draft', 'ajax_modern_attach'], true)) {
        return modern_valid_compose($post, $page);
    }
    if ($page === 'ajax_modern_identity') {
        return modern_valid_identity($post);
    }
    if ($page === 'ajax_modern_search') {
        // Scope "folder" names one account and one folder; the other scopes take no folder at all.
        $scope = $post['modern_scope'] ?? 'inboxes';
        if (modern_parse_search($post['modern_query'] ?? null) === null || !in_array($scope, ['inboxes', 'everywhere', 'folder'], true)) { return false; }
        if ($scope === 'folder') {
            return $sid($post['imap_server_id'] ?? null) && $hex($post['folder'] ?? null) && modern_mailbox_name_ok(hex2bin($post['folder']));
        }
        return !isset($post['folder']) && !isset($post['imap_server_id']);
    }
    if ($page === 'ajax_modern_tag') {
        return modern_parse_items($post['modern_items'] ?? null) !== null && in_array($post['modern_action'] ?? null, ['add', 'remove'], true)
            && is_string($post['modern_tag'] ?? null) && preg_match('/^[A-Za-z0-9_$.-]{1,64}$/D', $post['modern_tag']) === 1 && $post['modern_tag'][0] !== '\\';
    }
    if ($page === 'ajax_modern_folders') {
        return $sid($post['imap_server_id'] ?? null);
    }
    if ($page === 'ajax_modern_folder') {
        $a = $post['modern_action'] ?? null;
        if (!$sid($post['imap_server_id'] ?? null) || !in_array($a, ['create', 'rename', 'delete', 'special', 'unspecial', 'detect', 'subscribe', 'unsubscribe'], true)) { return false; }
        if (isset($post['folder']) && !$hex($post['folder'])) { return false; }
        if (isset($post['modern_parent']) && $post['modern_parent'] !== '' && !$hex($post['modern_parent'])) { return false; }
        if (in_array($a, ['create', 'rename', 'delete'], true)) {
            if (isset($post['modern_role'])) { return false; }
            if ($a !== 'create' && !isset($post['folder'])) { return false; }
            if ($a !== 'delete' && (!is_string($post['modern_name'] ?? null) || strlen($post['modern_name']) > 200)) { return false; }
            return true;
        }
        // The new actions take exactly their own fields.
        if (isset($post['modern_name']) || isset($post['modern_parent'])) { return false; }
        $role_ok = in_array($post['modern_role'] ?? null, modern_special_roles(), true);
        if ($a === 'detect') { return !isset($post['folder']) && !isset($post['modern_role']); }
        if ($a === 'unspecial') { return !isset($post['folder']) && $role_ok; }
        if ($a === 'special') { return isset($post['folder']) && $role_ok; }
        // subscribe, unsubscribe: the name is sent as a quoted IMAP string, so refuse quotes, backslashes and control characters.
        return isset($post['folder']) && !isset($post['modern_role']) && modern_mailbox_name_ok(hex2bin($post['folder']));
    }
    if ($page === 'ajax_modern_move') {
        $action = $post['modern_action'] ?? null;
        if (!in_array($action, ['move', 'copy', 'trash', 'archive', 'delete'], true) || modern_parse_items($post['modern_items'] ?? null) === null) { return false; }
        return in_array($action, ['move', 'copy'], true) ? modern_parse_dest($post['modern_dest'] ?? null) !== null : !isset($post['modern_dest']);
    }
    if ($page === 'ajax_modern_block') {
        return $sid($post['imap_server_id'] ?? null) && $hex($post['folder'] ?? null)
            && is_string($post['imap_msg_uid'] ?? null) && preg_match('/^[0-9]{1,20}$/D', $post['imap_msg_uid']) === 1
            && in_array($post['modern_action'] ?? null, ['status', 'block', 'unblock'], true)
            && ($post['scope'] ?? null) === 'sender';   // domain blocks can't be undone through Cypht (upstream F10)
    }
    if ($page === 'ajax_modern_snooze') {
        $a = $post['modern_action'] ?? null;
        if ($a === 'wake') { return !isset($post['modern_items']) || modern_parse_items($post['modern_items']) !== null; }
        if ($a !== 'snooze' || modern_parse_items($post['modern_items'] ?? null) === null) { return false; }
        return modern_valid_until($post['modern_until'] ?? null, time());
    }
    if ($page === 'ajax_modern_contacts') {
        $q = $post['modern_query'] ?? null;
        return is_string($q) && mb_strlen(trim($q)) >= 2 && mb_strlen($q) <= 100 && preg_match('/[\x00-\x1f\x7f]/', $q) !== 1;
    }
    if ($page === 'ajax_modern_related') {
        return modern_parse_message_ids($post['modern_ids'] ?? null) !== null;
    }
    if ($page === 'ajax_modern_part' || $page === 'ajax_modern_reattach') {
        $partre = '/^[0-9]{1,4}(\\.[0-9]{1,4}){0,20}$/D';
        $one = $sid($post['imap_server_id'] ?? null) && $hex($post['folder'] ?? null)
            && is_string($post['imap_msg_uid'] ?? null) && preg_match('/^[0-9]{1,20}$/D', $post['imap_msg_uid']) === 1;
        if (!$one) { return false; }
        if ($page === 'ajax_modern_part') {
            return is_string($post['modern_part'] ?? null) && preg_match($partre, $post['modern_part']) === 1
                && in_array($post['modern_mode'] ?? null, ['download', 'preview'], true);
        }
        $parts = is_string($post['modern_parts'] ?? null) ? explode(',', $post['modern_parts']) : [];
        if (!$parts || count($parts) > 20) { return false; }
        foreach ($parts as $pt) { if (preg_match($partre, $pt) !== 1) { return false; } }
        return true;
    }
    if ($page === 'ajax_modern_signature') {
        return $sid($post['modern_profile'] ?? null) && in_array($post['modern_format'] ?? null, ['html', 'text'], true)
            && is_string($post['modern_sig'] ?? null) && strlen($post['modern_sig']) <= 40000;
    }
    if ($page === 'ajax_modern_test') {
        return $sid($post['imap_server_id'] ?? null);
    }
    if ($page === 'ajax_modern_save') {
        // Save now: the password, and nothing else but one of "keep this tab's settings" or "load the saved ones".
        $force = !array_key_exists('modern_force', $post) || $post['modern_force'] === '1';
        $load = !array_key_exists('modern_load', $post) || ($post['modern_load'] === '1' && !array_key_exists('modern_force', $post));
        return is_string($post['modern_pass'] ?? null) && strlen($post['modern_pass']) >= 1 && strlen($post['modern_pass']) <= 1000 && $force && $load;
    }
    if ($page === 'ajax_modern_settings') {
        return !isset($post['modern_settings']) || modern_parse_settings($post['modern_settings']) !== null;
    }
    if ($page === 'ajax_modern_message' || $page === 'ajax_modern_images') {
        // imap_prefetch puts Cypht's handler in read-only mode: fetching never marks a
        // message read. Marking read is a separate, explicit ajax_modern_flag call.
        return !empty($post['imap_prefetch'])
            && is_string($post['imap_msg_uid'] ?? null) && preg_match('/^[0-9]{1,20}$/D', $post['imap_msg_uid']) === 1
            && $sid($post['imap_server_id'] ?? null)
            && $hex($post['folder'] ?? null);
    }
    if ($page === 'ajax_modern_previews') {
        // Same uid list shape as ajax_modern_flag: up to 100 numeric uids.
        $uids = $post['modern_uids'] ?? null;
        return $sid($post['imap_server_id'] ?? null) && $hex($post['folder'] ?? null)
            && is_string($uids) && preg_match('/^[0-9]{1,20}(,[0-9]{1,20}){0,99}$/D', $uids) === 1;
    }
    if ($page === 'ajax_modern_flag') {
        $uids = $post['modern_uids'] ?? null;
        return $sid($post['imap_server_id'] ?? null) && $hex($post['folder'] ?? null)
            && is_string($uids) && preg_match('/^[0-9]{1,20}(,[0-9]{1,20}){0,99}$/D', $uids) === 1
            && in_array($post['modern_action'] ?? null, ['read', 'unread', 'flag', 'unflag'], true);
    }
    if ($page === 'ajax_modern_list') {
        $path = $post['list_path'] ?? null;
        if (!is_string($path)) { return false; }
        if (!in_array($path, ['combined_inbox', 'unread', 'flagged', 'email'], true)) {
            if (preg_match('/^imap_([A-Za-z0-9_-]{1,64})_([0-9a-fA-F]{2,2000})$/D', $path, $m) !== 1 || strlen($m[2]) % 2 !== 0) {
                return false;
            }
        }
        if (array_key_exists('modern_cursor', $post) && $post['modern_cursor'] !== '' && modern_cursor_decode($post['modern_cursor']) === null) { return false; }
        if (array_key_exists('modern_limit', $post) && !(is_string($post['modern_limit']) && preg_match('/^[0-9]{1,3}$/D', $post['modern_limit']) && (int) $post['modern_limit'] >= 10 && (int) $post['modern_limit'] <= 100)) { return false; }
        foreach (['imap_server_ids' => $sid, 'imap_folder_ids' => $hex] as $k => $check) {
            if (array_key_exists($k, $post)) {
                $vals = explode(',', (string) $post[$k]);
                if (count($vals) > 50) { return false; }
                foreach ($vals as $v) { if (!$check($v)) { return false; } }
            }
        }
        return true;
    }
    if ($page === 'ajax_modern_accounts') {
        // No arguments, imap_server_id alone, or modern_action=names alone; anything else is refused.
        $id = array_key_exists('imap_server_id', $post);
        $action = $post['modern_action'] ?? null;
        if ($id && $action !== null) { return false; }
        if ($id) { return $sid($post['imap_server_id']); }
        if ($action !== null) { return $action === 'names'; }
        return true;
    }
    // Pages that take no arguments. Any other ajax_modern_* page without a branch above is refused (fail closed).
    return in_array($page, ['ajax_modern_about', 'ajax_modern_accounts', 'ajax_modern_identities', 'ajax_modern_scheduled'], true)
        || strpos((string) $page, 'ajax_modern_') !== 0;
}}


if (!function_exists('modern_shell_csp')) {
/** Content Security Policy for the client page. */
function modern_shell_csp() {
    // style-src allows inline styles because message HTML renders in a sandboxed srcdoc
    // frame, which inherits this policy, and mail formatting is inline CSS. Scripts stay
    // strictly 'self'; the frame adds its own policy with no scripts and no remote loads.
    return implode('; ', [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "frame-src 'self' blob:",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "object-src 'none'",
    ]);
}}

if (!function_exists('modern_read_manifest')) {
/**
 * Entry script and styles from the Vite build manifest.
 * @return array{js: string[], css: string[]}
 */
function modern_read_manifest($path) {
    $out = ['js' => [], 'css' => []];
    if (!is_readable($path)) { return $out; }
    $m = json_decode((string) file_get_contents($path), true);
    if (!is_array($m)) { return $out; }
    foreach ($m as $entry) {
        if (!is_array($entry) || empty($entry['isEntry'])) { continue; }
        $file = (string) ($entry['file'] ?? '');
        if (preg_match('/^[A-Za-z0-9._\/-]+\.js$/', $file) && strpos($file, '..') === false) { $out['js'][] = $file; }
        foreach ((array) ($entry['css'] ?? []) as $css) {
            if (is_string($css) && preg_match('/^[A-Za-z0-9._\/-]+\.css$/', $css) && strpos($css, '..') === false) { $out['css'][] = $css; }
        }
    }
    return $out;
}}

if (!function_exists('modern_shell_html')) {
/** The page that boots the client. The CSRF key travels in a meta tag, never in the URL. */
function modern_shell_html($page_key, $base, array $assets, $lang = 'en') {
    $e = function ($v) { return htmlspecialchars((string) $v, ENT_QUOTES | ENT_HTML5, 'UTF-8'); };
    $lang = preg_match('/^[a-z]{2}(-[A-Za-z]{2})?$/', (string) $lang) ? $lang : 'en';
    $html = '<!DOCTYPE html><html lang="' . $e($lang) . '"><head><meta charset="utf-8">'
        . '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
        . '<meta name="hm-page-key" content="' . $e($page_key) . '">'
        . '<meta name="modern-api" content="' . $e(MODERN_API_VERSION) . '">'
        . '<link rel="icon" href="data:,">'
        . '<title>Mail</title>';
    foreach ($assets['css'] as $css) { $html .= '<link rel="stylesheet" href="' . $e($base . $css) . '">'; }
    $html .= '</head><body><div id="app"><noscript>Mail needs JavaScript. <a href="?page=home">Open the classic interface</a>.</noscript></div>';
    foreach ($assets['js'] as $js) { $html .= '<script type="module" src="' . $e($base . $js) . '"></script>'; }
    return $html . '</body></html>';
}}

if (!function_exists('modern_cursor_encode')) {
/** Opaque cursor: per-source offsets into each folder's newest-first order. */
function modern_cursor_encode(array $offsets) {
    $clean = [];
    foreach ($offsets as $k => $v) { $clean[(string) $k] = max(0, (int) $v); }
    return rtrim(strtr(base64_encode(json_encode(['v' => 1, 'o' => $clean])), '+/', '-_'), '=');
}}

if (!function_exists('modern_cursor_decode')) {
/**
 * Decode and validate a cursor. Anything malformed yields null (start from the top),
 * keys must look like "<server id>:<hex folder>", offsets are bounded.
 * @return array<string,int>|null
 */
function modern_cursor_decode($cursor) {
    if (!is_string($cursor) || $cursor === '' || strlen($cursor) > 8192 || !preg_match('/^[A-Za-z0-9_-]+$/D', $cursor)) { return null; }
    $json = base64_decode(strtr($cursor, '-_', '+/'), true);
    if ($json === false) { return null; }
    $d = json_decode($json, true);
    if (!is_array($d) || ($d['v'] ?? null) !== 1 || !is_array($d['o'] ?? null) || count($d['o']) > 200) { return null; }
    $out = [];
    foreach ($d['o'] as $k => $v) {
        if (!is_string($k) || !preg_match('/^[A-Za-z0-9_-]{1,64}:(?:[0-9a-f]{2}){1,1000}$/D', $k)) { return null; }
        if (!is_int($v) || $v < 0 || $v > 1000000) { return null; }
        $out[$k] = $v;
    }
    return $out;
}}

if (!function_exists('modern_merge_page')) {
/**
 * k-way merge of per-source pages into one newest-first page.
 * @param array $sources key => ['offset' => int, 'total' => int, 'rows' => normalised rows, newest first]
 * @param int $limit page size
 * @return array{messages: array, offsets: array<string,int>, has_more: bool, total: int}
 */
function modern_merge_page(array $sources, $limit) {
    $limit = max(1, min(200, (int) $limit));
    $all = [];
    foreach ($sources as $key => $s) {
        foreach (($s['rows'] ?? []) as $r) { $r['_src'] = $key; $all[] = $r; }
    }
    $all = modern_sort_messages($all);
    $page = array_slice($all, 0, $limit);
    $used = array_fill_keys(array_keys($sources), 0);
    foreach ($page as &$r) { $used[$r['_src']]++; unset($r['_src']); }
    unset($r);
    $offsets = [];
    $has_more = false;
    $total = 0;
    foreach ($sources as $key => $s) {
        $offsets[$key] = (int) ($s['offset'] ?? 0) + $used[$key];
        $total += (int) ($s['total'] ?? 0);
        if ($offsets[$key] < (int) ($s['total'] ?? 0)) { $has_more = true; }
    }
    return ['messages' => $page, 'offsets' => $offsets, 'has_more' => $has_more, 'total' => $total];
}}

if (!function_exists('modern_parse_preview_rows')) {
/**
 * Extract uid => preview text from tokenised `UID FETCH ... (UID PREVIEW)` response rows.
 * @param array $rows rows of tokens as returned by Cypht's get_response(false, true)
 * @return array<string,string>
 */
function modern_parse_preview_rows(array $rows) {
    $out = [];
    foreach ($rows as $row) {
        if (!is_array($row)) { continue; }
        $uid = null; $preview = null;
        $n = count($row);
        for ($i = 0; $i < $n - 1; $i++) {
            $t = is_string($row[$i]) ? mb_strtoupper($row[$i]) : '';
            if ($t === 'UID' && preg_match('/^\d+$/', (string) $row[$i + 1])) { $uid = (string) $row[$i + 1]; }
            if ($t === 'PREVIEW' && is_string($row[$i + 1]) && mb_strtoupper($row[$i + 1]) !== 'NIL') { $preview = $row[$i + 1]; }
        }
        if ($uid !== null && $preview !== null) {
            // An empty PREVIEW arrives as the ')' that follows it (Cypht's parser drops empty strings);
            // raw HTML, rule rows and noise clean to null and leave the uid out, so the client can ask.
            $clean = modern_clean_preview($preview);
            if ($clean !== null) { $out[$uid] = $clean; }
        }
    }
    return $out;
}}

if (!function_exists('modern_clean_preview')) {
/**
 * Readable preview line from a server PREVIEW or extracted text: null when the text holds an
 * HTML tag; otherwise entities decoded, invisible characters, long addresses and rule rows removed,
 * white space collapsed, cut to 300 characters — null when nothing readable is left.
 * @return string|null
 */
function modern_clean_preview($text) {
    if (!is_string($text) || preg_match('/<(?:!|\\/?[a-z][a-z0-9]*[\\s>\\/])/i', $text)) { return null; }
    $t = html_entity_decode($text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $t = str_replace(["\u{200b}", "\u{200c}", "\u{200e}", "\u{200f}", "\u{34f}", "\u{ad}", "\u{feff}"], '', $t);
    $t = preg_replace('/https?:\/\/[^\s>]{33,}/', ' ', $t);   // addresses of 40 characters or more; '>' kept out so a wrapped <address> leaves empty brackets
    $t = preg_replace('/[-_=*~#]{3,}/', ' ', $t);
    $t = preg_replace('/\(\s*\)|\[\s*\]|<\s*>/', ' ', $t);
    $t = trim(modern_str(preg_replace('/\s+/u', ' ', $t), 300));
    return preg_match('/[\\p{L}\\p{N}\\p{S}]/u', $t) === 1 ? $t : null;
}}

if (!function_exists('modern_body_preview')) {
/**
 * Readable preview from the raw header block and body of a message or part: the first readable
 * text, decoded and cleaned; '' when nothing is readable. $header is the raw Content-Type /
 * Content-Transfer-Encoding block of the message or part (continuation lines are unfolded here),
 * $body its raw, possibly cut-off content. A multipart recurses into its parts (to depth 5): the
 * first text/plain part that yields text wins, otherwise the first text/html part; attachment parts
 * and every other type are skipped.
 */
function modern_body_preview($header, $body, $depth = 0) {
    $read = null;
    $read = function ($header, $body, $depth) use (&$read) {
        $header = preg_replace('/\r\n[ \t]+/', ' ', (string) $header);   // unfold
        $ctype = '';
        if (preg_match('/^content-type:([^\r\n]*)/im', $header, $m)) { $ctype = trim($m[1]); }
        $param = function ($name) use ($ctype) {
            if (preg_match('/;\s*' . preg_quote($name, '/') . '\s*=\s*(?:"([^"]*)"|([^;\s]+))/i', $ctype, $m, PREG_UNMATCHED_AS_NULL)) {
                return trim($m[1] ?? $m[2] ?? '');
            }
            return '';
        };
        $type = strtolower(trim(strtok($ctype, ';') ?: ''));
        if (strpos($type, 'multipart/') === 0) {
            $boundary = $param('boundary');
            if ($boundary === '' || $depth >= 5) { return ['', '']; }
            $html = null;
            foreach (array_slice(explode('--' . $boundary, (string) $body), 1) as $part) {
                if ($part === '' || strncmp(ltrim($part, " \t"), '--', 2) === 0) { break; }   // the closing boundary
                $sec = preg_split('/\r?\n\r?\n/', $part, 2);
                $phead = ltrim((string) $sec[0], "\r\n \t");
                $pbody = rtrim($sec[1] ?? '', "\r\n");
                if (preg_match('/^content-disposition:\s*attachment/im', $phead)) { continue; }
                list($kind, $text) = $read($phead, $pbody, $depth + 1);
                if ($text === '') { continue; }
                if ($kind === 'plain') { return ['plain', $text]; }
                if ($html === null) { $html = $text; }
            }
            return $html === null ? ['', ''] : ['html', $html];
        }
        if ($type !== '' && $type !== 'text/plain' && $type !== 'text/html') { return ['', '']; }
        $kind = $type === 'text/html' ? 'html' : 'plain';
        $enc = '';
        if (preg_match('/^content-transfer-encoding:([^\r\n]*)/im', $header, $m)) { $enc = strtolower(trim($m[1])); }
        $body = (string) $body;
        if ($enc === 'base64') {
            // Drop characters outside the alphabet and a cut-off tail before decoding.
            $b = preg_replace('/[^A-Za-z0-9+\/=]/', '', $body);
            if (strlen($b) % 4 === 1) { $b = substr($b, 0, -1); }
            $body = (string) base64_decode($b);
        } elseif ($enc === 'quoted-printable') {
            $body = quoted_printable_decode($body);
        }
        $cs = strtoupper($param('charset'));
        if ($cs !== '' && $cs !== 'UTF-8' && $cs !== 'UTF8') {
            try { $body = mb_convert_encoding($body, 'UTF-8', $cs); } catch (ValueError) { $cs = 'UTF-8'; }   // unknown charset: treated as UTF-8
        }
        $body = mb_scrub($body);
        if ($kind === 'html') {
            // Also when a closing tag is cut off, and the last tag itself.
            $body = preg_replace('#<(head|style|script|title)\b[^>]*>.*?(</\1\s*>|$)#is', ' ', $body);
            $body = preg_replace('#<!--.*?(-->|$)#s', ' ', $body);
            $body = preg_replace('/<[^>]*$/', ' ', $body);
            $body = modern_html_to_text($body);
        }
        $clean = modern_clean_preview($body);
        if ($clean === null && $body !== '' && strpos($body, '<') !== false) {
            // Text that came from html or plain and still trips the tag rule: remove the tags instead of giving up.
            $clean = modern_clean_preview(strip_tags($body));
        }
        return [$kind, (string) $clean];
    };
    return $read((string) $header, (string) $body, $depth)[1];
}}

if (!function_exists('modern_parse_body_rows')) {
/**
 * uid => preview from the reply to `UID FETCH <uids> (UID BODY.PEEK[HEADER.FIELDS
 * (CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.16384>)`. The header is the token
 * after the first `]` that follows `BODY[HEADER.FIELDS`; the text the token after `BODY[TEXT`, `]`
 * and the optional `<0>`. Items may come in any order, and an empty item is missing from the row (the
 * next token is then `)`, `UID` or `BODY[…`), which reads as empty. A row with a uid always yields an
 * entry, '' when nothing readable.
 * @param array $rows rows of tokens as returned by Cypht's get_response(false, true)
 * @return array<string,string>
 */
function modern_parse_body_rows(array $rows) {
    $out = [];
    foreach ($rows as $row) {
        if (!is_array($row)) { continue; }
        $uid = null; $header = null; $text = null;
        $n = count($row);
        for ($i = 0; $i < $n; $i++) {
            $t = is_string($row[$i]) ? $row[$i] : '';
            $u = mb_strtoupper($t);
            if ($u === 'UID' && isset($row[$i + 1]) && preg_match('/^\d+$/', (string) $row[$i + 1])) { $uid = (string) $row[$i + 1]; continue; }
            if (strncmp($u, 'BODY[', 5) !== 0) { continue; }
            $is_hdr = strpos($u, 'HEADER.FIELDS') !== false;
            $is_txt = !$is_hdr && strpos($u, 'TEXT') !== false;
            if (!$is_hdr && !$is_txt) { continue; }
            $at = strpos($t, ']') !== false ? $i + 1 : null;   // ']' inside the token, or a token of its own
            if ($at === null) {
                for ($j = $i + 1; $j < $n; $j++) {
                    if (is_string($row[$j]) && $row[$j] === ']') { $at = $j + 1; break; }
                }
                if ($at === null) { continue; }
            }
            $next = $at < $n && is_string($row[$at]) ? $row[$at] : ')';
            $nu = mb_strtoupper($next);
            if (preg_match('/^<\d+(\.\d+)*>$/', $next)) {
                $next = $at + 1 < $n && is_string($row[$at + 1]) ? $row[$at + 1] : ')';
                $nu = mb_strtoupper($next);
                $at++;
            }
            if (!($nu === ')' || $nu === 'UID' || strncmp($nu, 'BODY[', 5) === 0)) {
                if ($is_hdr) { $header = $next; } else { $text = $next; }
                $i = $at;   // the value token is consumed
            }
        }
        if ($uid !== null) {
            $out[$uid] = modern_body_preview((string) ($header ?? ''), (string) ($text ?? ''));
        }
    }
    return $out;
}}

if (!function_exists('modern_list_filter')) {
/** IMAP search filter for a list path. */
function modern_list_filter($path) {
    if ($path === 'unread') { return 'UNSEEN'; }
    if ($path === 'flagged') { return 'FLAGGED'; }
    return 'ALL';
}}


if (!defined('MODERN_VERSION')) {
    /** This module's version: YYYY.MM.N (project decision). Kept in step with client/package.json. */
    define('MODERN_VERSION', '2026.12.1');
}

if (!function_exists('modern_release_tag')) {
/**
 * Normalise a release tag ("v2.14.0" or "2.14.0") to "2.14.0"; anything else is null.
 * Only plain stable versions are accepted, so pre-releases never trigger an update notice.
 */
function modern_release_tag($tag) {
    if (!is_string($tag) || preg_match('/^v?(\d{1,4}\.\d{1,4}\.\d{1,4})$/', trim($tag), $m) !== 1) {
        return null;
    }
    return $m[1];
}}

if (!function_exists('modern_parse_latest_release')) {
/** Read tag_name from GitHub's "latest release" JSON. Other fields (html_url etc.) are ignored on purpose. */
function modern_parse_latest_release($body) {
    if (!is_string($body) || strlen($body) > 2000000) { return null; }
    $data = json_decode($body, true);
    if (!is_array($data) || !empty($data['draft']) || !empty($data['prerelease'])) { return null; }
    return modern_release_tag($data['tag_name'] ?? null);
}}

if (!function_exists('modern_about')) {
/**
 * What the client shows under the profile button. The update link is built here from the
 * validated tag, never taken from the network response.
 * @param string|null $release  running Cypht release, or null when the deployment doesn't say
 * @param string|null $latest   newest stable release, or null when unknown or the check is off
 */
function modern_about($release, $latest, $check_enabled) {
    $release = modern_release_tag($release);
    $latest = $check_enabled ? modern_release_tag($latest) : null;
    $update = null;
    if ($release !== null && $latest !== null && version_compare($latest, $release, '>')) {
        $update = ['version' => $latest, 'url' => 'https://github.com/cypht-org/cypht/releases/tag/v' . $latest];
    }
    return ['cypht' => $release, 'module' => MODERN_VERSION, 'update' => $update, 'update_check' => (bool) $check_enabled];
}}


if (!function_exists('modern_parse_settings')) {
/**
 * Settings the new interface stores in Cypht's user settings (saved with your password).
 * Only these keys and shapes are accepted; anything else refuses the whole request.
 *   account_order: account ids, in display order (≤ 100)
 *   image_senders: sender addresses whose remote images load automatically (≤ 1000)
 *   favorites: mailboxes pinned in the sidebar, `<account id>:<path hex>` (≤ 50, no duplicates)
 */
function modern_parse_settings($json) {
    if (!is_string($json) || strlen($json) > 100000) { return null; }
    $d = json_decode($json, true);
    if (!is_array($d) || !$d || array_diff(array_keys($d), ['account_order', 'image_senders', 'saved_searches', 'account_style', 'only_subscribed_folders', 'shortcuts', 'highlights', 'favorites'])) { return null; }
    $out = [];
    if (array_key_exists('account_order', $d)) {
        $v = $d['account_order'];
        if (!is_array($v) || count($v) > 100 || array_values($v) !== $v) { return null; }
        foreach ($v as $id) { if (!is_string($id) || preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $id) !== 1) { return null; } }
        if (count(array_unique($v)) !== count($v)) { return null; }
        $out['account_order'] = $v;
    }
    if (array_key_exists('favorites', $d)) {
        // A list like account_order: anything wrong refuses the whole request.
        $v = $d['favorites'];
        if (!is_array($v) || count($v) > 50 || array_values($v) !== $v) { return null; }
        foreach ($v as $e) { if (!is_string($e) || preg_match('/^[A-Za-z0-9_-]{1,64}:(?:[0-9a-f]{2}){1,500}$/D', $e) !== 1) { return null; } }
        if (count(array_unique($v)) !== count($v)) { return null; }
        $out['favorites'] = array_values($v);
    }
    if (array_key_exists('image_senders', $d)) {
        $v = $d['image_senders'];
        if (!is_array($v) || count($v) > 1000 || array_values($v) !== $v) { return null; }
        $clean = [];
        foreach ($v as $a) {
            if (!is_string($a) || strlen($a) > 254 || filter_var($a, FILTER_VALIDATE_EMAIL) === false) { return null; }
            $clean[] = mb_strtolower($a);
        }
        $out['image_senders'] = array_values(array_unique($clean));
    }
    if (array_key_exists('saved_searches', $d)) {
        $v = $d['saved_searches'];
        if (!is_array($v) || count($v) > 50 || array_values($v) !== $v) { return null; }
        $clean = [];
        foreach ($v as $s) {
            if (!is_array($s) || array_diff(array_keys($s), ['name', 'q']) || !is_string($s['name'] ?? null) || !is_string($s['q'] ?? null)) { return null; }
            if ($s['name'] === '' || mb_strlen($s['name']) > 80 || mb_strlen($s['q']) > 500 || preg_match('/[\x00-\x1f\x7f]/u', $s['name'] . $s['q'])) { return null; }
            $clean[] = ['name' => $s['name'], 'q' => $s['q']];
        }
        $out['saved_searches'] = $clean;
    }
    if (array_key_exists('account_style', $d)) {
        // Per-account monogram and colour. Colours are names from a fixed palette, never CSS.
        $v = $d['account_style'];
        if (!is_array($v) || count($v) > 100 || ($v && array_values($v) === $v)) { return null; }
        $clean = [];
        foreach ($v as $id => $st) {
            if (!is_string($id) || preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $id) !== 1 || !is_array($st) || array_diff(array_keys($st), ['mono', 'color'])) { return null; }
            $one = [];
            if (array_key_exists('mono', $st)) {
                if (!is_string($st['mono']) || preg_match('/^[\p{L}\p{N}]{1,2}$/uD', $st['mono']) !== 1) { return null; }
                $one['mono'] = mb_strtoupper($st['mono']);
            }
            if (array_key_exists('color', $st)) {
                if (!in_array($st['color'], MODERN_ACCOUNT_COLORS, true)) { return null; }
                $one['color'] = $st['color'];
            }
            if ($one) { $clean[$id] = $one; }
        }
        $out['account_style'] = $clean;
    }
    if (array_key_exists('only_subscribed_folders', $d)) {
        if (!is_bool($d['only_subscribed_folders'])) { return null; }
        $out['only_subscribed_folders'] = $d['only_subscribed_folders'];
    }
    if (array_key_exists('shortcuts', $d)) {
        $v = modern_parse_shortcuts($d['shortcuts']);
        if ($v === null) { return null; }
        $out['shortcuts'] = $v;
    }
    if (array_key_exists('highlights', $d)) {
        $v = modern_parse_highlights($d['highlights']);
        if ($v === null) { return null; }
        $out['highlights'] = $v;
    }
    return $out;
}}

// Default keys of the shortcuts a person can change. Keep in step with DEFAULT_KEYS in client/src/keyboard.ts
// (a test compares the two). Escape, Ctrl/⌘+Enter (send) and the context-menu key are fixed.
if (!defined('MODERN_SHORTCUT_DEFAULTS')) {
    define('MODERN_SHORTCUT_DEFAULTS', [
        'next' => 'j', 'prev' => 'k', 'open' => 'Enter', 'toggleUnread' => 'u', 'toggleFlag' => 's',
        'compose' => 'c', 'reply' => 'r', 'replyAll' => 'a', 'forward' => 'f', 'check' => 'x',
        'archive' => 'e', 'trash' => '#', 'moveTo' => 'v', 'undo' => 'Mod+z', 'selectAll' => 'Mod+a',
        'menu' => 'Shift+F10', 'palette' => 'Mod+k', 'search' => '/', 'tags' => 'l', 'snooze' => 'b', 'help' => '?',
    ]);
    // Fixed second keys: always work, so no other action may take them.
    define('MODERN_SHORTCUT_ALIASES', ['ArrowDown' => 'next', 'ArrowUp' => 'prev', 'Delete' => 'trash']);
}

if (!function_exists('modern_shortcut_key_error')) {
/**
 * Why a key string cannot be a shortcut: 'shape' (not a key string) or 'reserved' (the browser or this
 * interface owns it); null when it is fine. Reserved: Escape, any Alt combo (browser menus, tab switching)
 * and every Ctrl/⌘ combo except Z, A and K (Ctrl/⌘+W, T, N, Q, L, R, P, S, F, digits … belong to the browser).
 */
function modern_shortcut_key_error($key, $action = null) {
    if (!is_string($key) || preg_match('/^(Mod\+)?(Shift\+)?(Alt\+)?([a-z0-9#\/?]|Enter|Delete|Escape|ArrowUp|ArrowDown|F10)$/D', $key) !== 1) { return 'shape'; }
    // Escape (also with Shift) is fixed; Enter and Shift+Enter belong to Open: any other action on them would steal Enter from focused buttons and links.
    if (preg_match('/Escape$/D', $key) === 1 || strpos($key, 'Alt+') !== false) { return 'reserved'; }
    if ($action !== 'open' && preg_match('/^(Shift\+)?Enter$/D', $key) === 1) { return 'reserved'; }
    if (strpos($key, 'Mod+') === 0 && preg_match('/^Mod\+[zak]$/D', $key) !== 1) { return 'reserved'; }
    return null;
}}

if (!function_exists('modern_parse_shortcuts')) {
/**
 * Shortcut changes: map action -> key string, only actions in MODERN_SHORTCUT_DEFAULTS, max 40, no reserved
 * key, and no key used by two actions (counting every default and the fixed second keys). Entries equal to
 * the default are dropped. Returns null when anything is wrong.
 */
function modern_parse_shortcuts($v) {
    // A list has integer keys, which the is_string() test below refuses. Max 40 is a cap before the loop (only 21 actions exist).
    if (!is_array($v) || count($v) > 40) { return null; }
    $clean = [];
    foreach ($v as $action => $key) {
        if (!is_string($action) || !isset(MODERN_SHORTCUT_DEFAULTS[$action])) { return null; }
        if (modern_shortcut_key_error($key, $action) !== null) { return null; }
        if ($key !== MODERN_SHORTCUT_DEFAULTS[$action]) { $clean[$action] = $key; }
    }
    $owner = MODERN_SHORTCUT_ALIASES;
    foreach (array_merge(MODERN_SHORTCUT_DEFAULTS, $clean) as $action => $key) {
        if (isset($owner[$key]) && $owner[$key] !== $action) { return null; }
        $owner[$key] = $action;
    }
    return $clean;
}}

if (!function_exists('modern_parse_highlights')) {
/** Highlight rules: list of {match: from|to|tag|account, value, style: bold|tag}; max 50, value 1–200 chars, no control or format (bidi) characters. */
function modern_parse_highlights($v) {
    if (!is_array($v) || count($v) > 50 || array_values($v) !== $v) { return null; }
    $clean = [];
    foreach ($v as $r) {
        if (!is_array($r) || array_diff(array_keys($r), ['match', 'value', 'style']) || count($r) !== 3) { return null; }
        if (!in_array($r['match'], ['from', 'to', 'tag', 'account'], true) || !in_array($r['style'], ['bold', 'tag'], true)) { return null; }
        if (!is_string($r['value']) || preg_match('/[\p{Cc}\p{Cf}]/u', $r['value']) !== 0) { return null; }
        $val = trim($r['value']);
        if ($val === '' || mb_strlen($val) > 200) { return null; }
        $clean[] = ['match' => $r['match'], 'value' => $val, 'style' => $r['style']];
    }
    return $clean;
}}

if (!defined('MODERN_ACCOUNT_COLORS')) {
    define('MODERN_ACCOUNT_COLORS', ['blue', 'amber', 'violet', 'green', 'teal', 'rose', 'slate', 'olive']);
}

if (!function_exists('modern_pages')) {
/** Cypht pages the settings screen can link to, given the enabled modules. Fixed list, no user input. */
function modern_pages($modules) {
    $mods = is_array($modules) ? $modules : [];
    $map = [
        'servers' => ['imap', 'smtp'], 'settings' => ['core'], 'profiles' => ['profiles'], 'folders' => ['imap_folders'],
        'sieve_filters' => ['sievefilters'], 'block_list' => ['sievefilters'], 'contacts' => ['contacts'],
        'calendar' => ['calendar'], 'pgp' => ['pgp'], 'change_password' => ['account'], 'save' => ['core'], 'recover_settings' => ['recover_settings'],
    ];
    $out = [];
    foreach ($map as $page => $need) {
        if (array_intersect($need, $mods)) { $out[] = $page; }
    }
    return $out;
}}

if (!function_exists('modern_server_info')) {
/** What the settings screen shows about a server. Passwords and tokens are never included. */
function modern_server_info($d) {
    if (!is_array($d)) { return null; }
    $port = $d['port'] ?? null;
    return [
        'host' => modern_str($d['server'] ?? '', 255),
        'port' => is_numeric($port) ? (int) $port : null,
        'tls' => !empty($d['tls']),
        'user' => modern_str($d['user'] ?? '', 254),
        'oauth' => ($d['auth'] ?? '') === 'xoauth2',
    ];
}}

if (!function_exists('modern_order_accounts')) {
/** Apply a saved order: listed accounts first in that order, unknown ids ignored, new accounts after. */
function modern_order_accounts(array $accounts, $order) {
    if (!is_array($order) || !$order) { return $accounts; }
    $rank = array_flip(array_values(array_filter($order, 'is_string')));
    $i = 0;
    foreach ($accounts as &$a) { $a['_i'] = $i++; }
    unset($a);
    usort($accounts, function ($a, $b) use ($rank) {
        $ra = $rank[$a['id']] ?? PHP_INT_MAX; $rb = $rank[$b['id']] ?? PHP_INT_MAX;
        return $ra === $rb ? $a['_i'] <=> $b['_i'] : $ra <=> $rb;
    });
    foreach ($accounts as &$a) { unset($a['_i']); }
    unset($a);
    return $accounts;
}}

if (!function_exists('modern_image_fetch')) {
/** Fetch one image for the proxy, or null. See Hm_Handler_modern_images for the rules. */
function modern_image_fetch($url, $max_bytes = 3145728) {
        if (!modern_image_url_ok($url) || !function_exists('curl_init')) { return null; }
        $p = parse_url($url);
        $host = trim($p['host'], '[]');
        $port = isset($p['port']) ? (int) $p['port'] : (strtolower($p['scheme']) === 'https' ? 443 : 80);
        $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : (@gethostbynamel($host) ?: []);
        if (!$ips) { return null; }
        foreach ($ips as $ip) { if (!modern_ip_public($ip)) { return null; } }
        $ip = $ips[0];
        $buf = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RESOLVE => [$host . ':' . $port . ':' . $ip],   // pin: no second DNS answer (rebinding)
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_CONNECTTIMEOUT => 3, CURLOPT_TIMEOUT => 6,
            CURLOPT_HTTPHEADER => ['Accept: image/avif,image/webp,image/png,image/jpeg,image/gif'],
            CURLOPT_USERAGENT => 'Mozilla/5.0', CURLOPT_COOKIE => '', CURLOPT_PROXY => '',
            CURLOPT_WRITEFUNCTION => function ($c, $data) use (&$buf, $max_bytes) {
                $buf .= $data;
                return strlen($buf) > $max_bytes ? 0 : strlen($data);
            },
        ]);
        $ok = curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $primary = curl_getinfo($ch, CURLINFO_PRIMARY_IP);
        curl_close($ch);
        if (!$ok || $code !== 200 || ($primary && !modern_ip_public($primary))) { return null; }
        return $buf;
}}

if (!function_exists('modern_parse_items')) {
/**
 * "server:hexfolder:uid,..." → [[server, hexfolder, uid], ...] or null if anything is malformed.
 * At most 100 messages per request.
 */
function modern_parse_items($s) {
    if (!is_string($s) || $s === '' || strlen($s) > 250000) { return null; }
    $out = [];
    foreach (explode(',', $s) as $it) {
        if (preg_match('/^([A-Za-z0-9_-]{1,64}):((?:[0-9a-fA-F]{2}){1,1000}):([0-9]{1,20})$/D', $it, $m) !== 1) { return null; }
        $out[] = [$m[1], strtolower($m[2]), $m[3]];
    }
    return count($out) <= 100 ? $out : null;
}}

if (!function_exists('modern_parse_dest')) {
/** "server:hexfolder" → [server, hexfolder] or null. */
function modern_parse_dest($s) {
    if (!is_string($s) || preg_match('/^([A-Za-z0-9_-]{1,64}):((?:[0-9a-fA-F]{2}){1,1000})$/D', $s, $m) !== 1) { return null; }
    return [$m[1], strtolower($m[2])];
}}

if (!function_exists('modern_group_items')) {
/** Group items by server and folder: [server => [hexfolder => [uids]]], order kept. */
function modern_group_items(array $items) {
    $g = [];
    foreach ($items as [$sid, $hex, $uid]) { $g[$sid][$hex][] = $uid; }
    return $g;
}}

if (!function_exists('modern_header_safe')) {
/** No CR, LF or NUL: anything that ends up in a mail header must be one line (header injection). */
function modern_header_safe($v, $max) {
    return is_string($v) && strlen($v) <= $max && strpbrk($v, "\r\n\0") === false;
}}

if (!function_exists('modern_file_list_ok')) {
/** JSON list of at most 50 plain file names (no paths). */
function modern_file_list_ok($v) {
    if ($v === null || $v === '') { return true; }
    $d = is_string($v) && strlen($v) < 20000 ? json_decode($v, true) : null;
    if (!is_array($d) || count($d) > 50 || array_values($d) !== $d) { return false; }
    foreach ($d as $n) { if (modern_attachment_name($n) !== $n) { return false; } }
    return true;
}}

if (!function_exists('modern_attachment_name')) {
/** A safe stored file name: base name only, no control characters, no leading dot, ≤ 180 bytes; '' if unusable. */
function modern_attachment_name($name) {
    if (!is_string($name)) { return ''; }
    $n = basename(str_replace('\\', '/', $name));
    $n = preg_replace('/[\x00-\x1f\x7f"<>:|?*]/u', '', $n);
    $n = trim((string) $n, " .");
    if ($n === '' || strlen($n) > 180 || !mb_check_encoding($n, 'UTF-8')) { return ''; }
    return $n;
}}

if (!function_exists('modern_valid_compose')) {
/** Shape checks for sending and saving drafts. Cypht then builds the MIME message itself. */
function modern_valid_compose(array $post, $page) {
    $sid = '/^[A-Za-z0-9_-]{1,64}(\.[0-9]{1,3})?$/D';
    if ($page === 'ajax_modern_send') {
        $ok = (string) ($post['smtp_send'] ?? '') === '1'
            && is_string($post['compose_smtp_id'] ?? null) && preg_match($sid, $post['compose_smtp_id']) === 1
            && modern_header_safe($post['compose_to'] ?? '', 20000) && modern_header_safe($post['compose_cc'] ?? '', 20000)
            && modern_header_safe($post['compose_bcc'] ?? '', 20000) && modern_header_safe($post['compose_subject'] ?? null, 998)
            && is_string($post['compose_body'] ?? null) && strlen($post['compose_body']) <= 10000000
            && in_array($post['modern_format'] ?? null, ['plain', 'markdown'], true)
            && preg_match('/^-?[0-9]{1,20}$/D', (string) ($post['draft_id'] ?? '')) === 1
            && modern_file_list_ok($post['send_uploaded_files'] ?? null);
        if (!$ok) { return false; }
        if (isset($post['compose_in_reply_to']) && $post['compose_in_reply_to'] !== '' && preg_match('/^<[^<>\s]{1,900}>$/D', $post['compose_in_reply_to']) !== 1) { return false; }
        $path = $post['compose_msg_path'] ?? null; $uid = $post['compose_msg_uid'] ?? null;
        if ($path !== null || $uid !== null) {
            return is_string($path) && preg_match('/^imap_[A-Za-z0-9_-]{1,64}_(?:[0-9a-f]{2}){1,1000}$/D', $path) === 1
                && is_scalar($uid) && preg_match('/^[0-9]{1,20}$/D', (string) $uid) === 1;
        }
        return true;
    }
    if ($page === 'ajax_modern_draft') {
        return is_string($post['draft_smtp'] ?? null) && preg_match($sid, $post['draft_smtp']) === 1
            && modern_header_safe($post['draft_to'] ?? '', 20000) && modern_header_safe($post['draft_cc'] ?? '', 20000)
            && modern_header_safe($post['draft_bcc'] ?? '', 20000) && modern_header_safe($post['draft_subject'] ?? '', 998)
            && is_string($post['draft_body'] ?? '') && strlen($post['draft_body'] ?? '') <= 10000000
            && in_array($post['modern_format'] ?? null, ['plain', 'markdown'], true)
            && preg_match('/^-?[0-9]{1,20}$/D', (string) ($post['draft_id'] ?? '')) === 1
            && (!isset($post['draft_in_reply_to']) || $post['draft_in_reply_to'] === '' || preg_match('/^<[^<>\s]{1,900}>$/D', $post['draft_in_reply_to']) === 1)
            && modern_valid_schedule($post['schedule'] ?? '', $post['draft_bcc'] ?? '', time())
            // A scheduled message takes no draft number.
            && (($post['schedule'] ?? '') === '' || (int) $post['draft_id'] === 0)
            && modern_file_list_ok($post['uploaded_files'] ?? null);
    }
    if ($page === 'ajax_modern_attach') {
        if (isset($post['modern_remove'])) { return modern_attachment_name($post['modern_remove']) === $post['modern_remove']; }
        return true;
    }
    return true;
}}

if (!function_exists('modern_identity_row')) {
/**
 * One profile as the client gets it: an explicit allow-list, never the stored record. The signature goes
 * out as safe views only. locked: Cypht refuses to delete an automatically created profile while its SMTP server exists.
 */
function modern_identity_row(array $p, callable $imap_for, ?callable $purify, $locked) {
    return [
        'name' => modern_str($p['name'] ?? '', 200),
        'address' => modern_str($p['address'] ?? '', 254),
        'replyto' => modern_str($p['replyto'] ?? '', 320),
        'remark' => modern_str($p['rmk'] ?? '', 1000),
        'smtp' => modern_sid($p['smtp_id'] ?? null),
        'account' => ($p['type'] ?? '') === 'imap' ? $imap_for((string) ($p['user'] ?? ''), (string) ($p['server'] ?? '')) : null,
        'default' => !empty($p['default']),
        'locked' => (bool) $locked,
        'profile_id' => modern_sid($p['id'] ?? null),
    ] + modern_sig_views($p['sig'] ?? '', $purify);
}}

if (!function_exists('modern_sid')) {
/** A server or profile id in the shape every endpoint accepts, else null. */
function modern_sid($v) {
    return is_string($v) && preg_match('/^[A-Za-z0-9_-]{1,64}$/', $v) === 1 ? $v : null;
}}

if (!function_exists('modern_identities')) {
/**
 * Sending identities in the order Cypht's compose page lists them. id is Cypht's compose_smtp_id
 * ("smtp.N" for a profile, "smtp" for a bare server). account is the IMAP account the profile
 * belongs to, so replies can default to the account that received the message.
 */
function modern_identities(array $smtp_servers, array $profiles, callable $imap_for, ?callable $purify = null) {
    $out = [];
    foreach ($smtp_servers as $srv) {
        if (!is_array($srv) || !isset($srv['id'])) { continue; }
        $mine = array_values(array_filter($profiles, fn ($p) => is_array($p) && (string) ($p['smtp_id'] ?? '') === (string) $srv['id']));
        if ($mine) {
            foreach ($mine as $i => $p) {
                $out[] = ['id' => $srv['id'] . '.' . ($i + 1)] + modern_identity_row($p, $imap_for, $purify, array_key_exists('autocreate', $p));
            }
        } else {
            $out[] = ['id' => (string) $srv['id'], 'name' => modern_str($srv['name'] ?? '', 200), 'address' => modern_str($srv['user'] ?? '', 254),
                      'account' => null, 'default' => false, 'profile_id' => null, 'replyto' => '', 'remark' => '', 'smtp' => modern_sid($srv['id']), 'locked' => false] + modern_sig_views('', $purify);
        }
    }
    return $out;
}}

if (!function_exists('modern_valid_identity')) {
/**
 * ajax_modern_identity arguments, exactly: create and edit carry every field (remark optional), delete
 * and default carry only the profile. Any other identity field is refused, so a request can't smuggle
 * user, server or signature through. Existence of the account and SMTP server is checked in the handler.
 */
function modern_valid_identity(array $post) {
    $sid = fn ($v) => is_string($v) && preg_match('/^[A-Za-z0-9_-]{1,64}$/D', $v) === 1;
    $text = fn ($v, $min, $max, $multiline) => is_string($v) && mb_check_encoding($v, 'UTF-8') && mb_strlen($v) >= $min && mb_strlen($v) <= $max
        && preg_match($multiline ? '/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/' : '/[\x00-\x1f\x7f]/', $v) !== 1;
    $mail = fn ($v) => is_string($v) && strlen($v) >= 3 && strlen($v) <= 320 && filter_var($v, FILTER_VALIDATE_EMAIL) !== false;
    $a = $post['modern_action'] ?? null;
    if (!in_array($a, ['create', 'edit', 'delete', 'default'], true)) { return false; }
    $fields = ['modern_profile', 'modern_name', 'modern_address', 'modern_replyto', 'imap_server_id', 'modern_smtp', 'modern_remark', 'modern_sig', 'modern_format'];
    $given = array_keys(array_intersect_key($post, array_flip($fields)));
    if ($a === 'delete' || $a === 'default') {
        return $given === ['modern_profile'] && $sid($post['modern_profile']);
    }
    $need = ['modern_name', 'modern_address', 'modern_replyto', 'imap_server_id', 'modern_smtp'];
    if ($a === 'edit') { $need[] = 'modern_profile'; }
    $allowed = array_merge($need, ['modern_remark']);
    if (array_diff($given, $allowed) || array_diff($need, $given)) { return false; }
    return ($a === 'create' || $sid($post['modern_profile']))
        && $text($post['modern_name'], 1, 200, false) && trim($post['modern_name']) !== ''
        && $mail($post['modern_address'])
        && $mail($post['modern_replyto'])
        && $sid($post['imap_server_id']) && $sid($post['modern_smtp'])
        && (!isset($post['modern_remark']) || $text($post['modern_remark'], 0, 1000, true));
}}

if (!function_exists('modern_parse_search')) {
/**
 * Structured search from the client → Cypht search arguments [targets, terms].
 * Text values never contain quotes or backslashes.
 * Dates are YYYY-MM-DD and become IMAP dates. Returns null if anything is malformed.
 */
function modern_parse_search($json) {
    if (!is_string($json) || strlen($json) > 4000) { return null; }
    $q = json_decode($json, true);
    if (!is_array($q) || array_diff(array_keys($q), ['text', 'from', 'to', 'subject', 'since', 'before', 'unread', 'flagged', 'tag', 'attachment'])) { return null; }
    $targets = []; $terms = [];
    foreach (['text' => 'TEXT', 'from' => 'FROM', 'to' => 'TO', 'subject' => 'SUBJECT'] as $k => $imap) {
        if (!isset($q[$k]) || $q[$k] === '') { continue; }
        if (!is_string($q[$k]) || mb_strlen($q[$k]) > 200) { return null; }
        $v = trim(preg_replace('/[\x00-\x1f\x7f"\\\\]+/u', ' ', $q[$k]));
        if ($v !== '') { $terms[] = [$imap, $v]; }
    }
    foreach (['since' => 'SINCE', 'before' => 'BEFORE'] as $k => $imap) {
        if (!isset($q[$k]) || $q[$k] === '') { continue; }
        if (!is_string($q[$k]) || preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $q[$k], $m) !== 1 || !checkdate((int) $m[2], (int) $m[3], (int) $m[1])) { return null; }
        $terms[] = [$imap, date('j-M-Y', gmmktime(0, 0, 0, (int) $m[2], (int) $m[3], (int) $m[1]))];
    }
    if (!empty($q['unread'])) { $targets[] = 'UNSEEN'; }
    if (!empty($q['flagged'])) { $targets[] = 'FLAGGED'; }
    if (isset($q['tag']) && $q['tag'] !== '') {
        if (!is_string($q['tag']) || preg_match('/^[A-Za-z0-9_$.-]{1,64}$/D', $q['tag']) !== 1) { return null; }
        $terms[] = ['KEYWORD', $q['tag']];
    }
    if (!empty($q['attachment'])) { $terms[] = ['HEADER Content-Type', 'multipart/mixed']; }
    if (!$targets && !$terms) { return null; }
    return [$targets ?: ['ALL'], $terms];
}}

if (!function_exists('modern_parse_flag_rows')) {
/** UID → keyword list, or the whole flag string with $all, from raw "* n FETCH (UID 12 FLAGS (\Seen tag1 $label1))" lines. */
function modern_parse_flag_rows(array $lines, $all = false) {
    $out = [];
    foreach ($lines as $l) {
        $row = is_array($l) ? implode(' ', array_map('strval', $l)) : (string) $l;
        // Only the first match: a preview (the sender's text) on the same row must never set another message's flags.
        if (!preg_match('/UID\s+(\d+)[^\n]*?FLAGS\s*\(\s*([^)]*)\)|FLAGS\s*\(\s*([^)]*)\)[^\n]*?UID\s+(\d+)/i', $row, $m)) { continue; }
        $flags = $m[1] !== '' ? $m[2] : $m[3];
        $out[$m[1] !== '' ? $m[1] : $m[4]] = $all ? trim($flags) : modern_keywords($flags);
    }
    return $out;
}}

if (!function_exists('modern_keywords')) {
/** Keywords (tags) from a flag list: user keywords only, not system flags or client bookkeeping. */
function modern_keywords($flags) {
    $skip = ['$forwarded', '$mdnsent', '$junk', '$notjunk', 'junk', 'nonjunk', '$phishing', '$submitpending', '$submitted', '$hasattachment', '$hasnoattachment', '$answered'];
    $out = [];
    foreach (preg_split('/\s+/', trim((string) $flags)) as $f) {
        // $MailFlagBit<n> is Apple Mail's own bookkeeping, never a tag.
        if ($f === '' || $f[0] === '\\' || in_array(mb_strtolower($f), $skip, true) || preg_match('/^\\$mailflagbit\\d$/i', $f) === 1
            || preg_match('/^[A-Za-z0-9_$.-]{1,64}$/', $f) !== 1) { continue; }
        $out[] = $f;
    }
    return array_values(array_unique($out));
}}

if (!function_exists('modern_append_meta')) {
/**
 * What a copy to another account must carry: flags, keywords and INTERNALDATE, from raw
 * `* n FETCH (FLAGS ... INTERNALDATE "...")` lines. Unlike modern_keywords(), every legal
 * keyword is kept ($Forwarded and friends): the copy must not lose them.
 * @param array $lines raw response lines (strings) of `UID FETCH n (FLAGS INTERNALDATE)`
 * @return array{seen:bool,flags:string[],keywords:string[],date:string|null}
 */
function modern_append_meta(array $lines) {
    $meta = ['seen' => false, 'flags' => [], 'keywords' => [], 'date' => null];
    foreach ($lines as $line) {
        $line = is_array($line) ? implode(' ', array_map('strval', $line)) : (string) $line;
        if (strncmp($line, '* ', 2) !== 0 || preg_match('/\bFLAGS \(([^)]*)\)/i', $line, $m) !== 1) { continue; }
        // Split on the space separator only: a keyword holding a CR must be rejected whole, not cut in two.
        foreach (preg_split('/ +/', trim($m[1])) as $token) {
            if ($token === '') { continue; }
            if ($token[0] === '\\') {
                foreach (['\\Seen', '\\Flagged', '\\Answered', '\\Draft'] as $name) {
                    if (strcasecmp(substr($token, 1), substr($name, 1)) === 0 && !in_array($name, $meta['flags'], true)) { $meta['flags'][] = $name; }
                }
            } elseif (preg_match('/^[A-Za-z0-9_$.-]{1,64}$/', $token) === 1 && !in_array($token, $meta['keywords'], true)) {
                $meta['keywords'][] = $token;
            }
        }
        // Cypht's get_response() parser strips the quotes around quoted strings, so the date arrives
        // quoted in raw server lines (unit tests) and bare after it (across()): accept both forms.
        if ($meta['date'] === null && preg_match('/INTERNALDATE "([ \d]\d-[A-Za-z]{3}-\d{4} \d{2}:\d{2}:\d{2} [+-]\d{4})"|\s([ \d]\d-[A-Za-z]{3}-\d{4} \d{2}:\d{2}:\d{2} [+-]\d{4})/i', $line, $d) === 1) {
            $meta['date'] = $d[1] !== '' ? $d[1] : $d[2];
        }
    }
    $meta['seen'] = in_array('\\Seen', $meta['flags'], true);
    return $meta;
}}

if (!function_exists('modern_true_date')) {
/**
 * The arrival date a copy must carry: a copy made before the copy fix keeps the copy's time
 * as its INTERNALDATE, and across() preserves INTERNALDATE, so the wrong date would travel on.
 * Only the header block (up to the first empty line) is read, so a `Received:` in the body is
 * ignored; folded lines are unfolded. The date comes after the last `;` of the FIRST `Received:`
 * header (the top one, written by the server that delivered the message), or from `Date:` when
 * there is none. Returned as an IMAP date-time, or $internal unchanged unless the header date is
 * valid and more than a day earlier.
 * @param string|null $internal INTERNALDATE of the source message
 * @param string $raw full raw message
 */
function modern_true_date($internal, $raw) {
    $raw = (string) $raw;
    $cut = strpos($raw, "\r\n\r\n");
    $lf = strpos($raw, "\n\n");
    if ($cut === false || ($lf !== false && $lf < $cut)) { $cut = $lf; }
    if ($cut !== false) { $raw = substr($raw, 0, $cut); }
    $flat = '';
    foreach (preg_split('/\r\n|\n|\r/', $raw) as $line) {
        if ($line !== '' && ($line[0] === ' ' || $line[0] === "\t")) { $flat .= ' ' . ltrim($line); }
        else { $flat .= "\n" . $line; }
    }
    $pick = null;
    foreach (explode("\n", $flat) as $line) {
        if (stripos($line, 'Received:') === 0) { $pick = substr($line, 9); break; }
        if ($pick === null && stripos($line, 'Date:') === 0) { $pick = substr($line, 5); }
    }
    if ($pick === null) { return $internal; }
    $semi = strrpos($pick, ';');
    $pick = trim($semi === false ? $pick : substr($pick, $semi + 1));
    $ts = strtotime(preg_replace('/\\([^)]*\\)/', '', $pick));
    $base = $internal === null ? false : strtotime($internal);
    if ($ts === false || $ts <= 0 || $base === false || $base - $ts <= 86400) { return $internal; }
    return gmdate('d-M-Y H:i:s', $ts) . ' +0000';
}}

if (!function_exists('modern_append')) {
/**
 * IMAP APPEND with flags and date, on a raw connection. Upstream append_start only takes
 * seen/draft and no date, so it cannot keep a copy's arrival time; utf7_encode and fgets are
 * protected, hence the Closure::call. $raw already ends in one CRLF; append_feed's CRLF closes
 * the literal and stays outside it (not counted in the size).
 */
function modern_append($conn, $folder, $raw, array $flags, $date) {
    if (preg_match('/[\x00-\x1f\x7f]/', $folder) === 1) { return false; }
    $ready = (function () use ($folder, $raw, $flags, $date) {
        $box = str_replace(['\\', '"'], ['\\\\', '\\"'], $this->utf7_encode($folder));
        $this->send_command('APPEND "' . $box . '" (' . implode(' ', $flags) . ')' . ($date ? ' "' . $date . '"' : '') . ' {' . strlen($raw) . "}\r\n");
        do { $line = (string) $this->fgets(); } while (strncmp($line, '* ', 2) === 0);
        return strncmp($line, '+', 1) === 0;
    })->call($conn);
    if (!$ready) { return false; }
    $conn->append_feed($raw . "\r\n");
    return $conn->append_end();
}}

if (!function_exists('modern_folder_name_ok')) {
/** A folder name the person typed: one level (no delimiter), no control characters, ≤ 200 bytes. */
function modern_folder_name_ok($name, $delim) {
    return is_string($name) && trim($name) === $name && $name !== '' && strlen($name) <= 200
        && preg_match('/[\x00-\x1f\x7f*%"\\\\]/u', $name) !== 1 && mb_check_encoding($name, 'UTF-8')
        && ($delim === '' || $delim === null || strpos($name, $delim) === false)
        && strcasecmp($name, 'INBOX') !== 0;
}}


if (!function_exists('modern_special_roles')) {
/** The roles a person can give a folder, with Cypht's own names (special_imap_folders keys). */
function modern_special_roles() { return ['sent', 'draft', 'trash', 'archive', 'junk']; }}

if (!function_exists('modern_mailbox_name_ok')) {
/** A folder name that is safe to put between quotes in an IMAP command: UTF-8, no control characters, no quote, no backslash. */
function modern_mailbox_name_ok($name) {
    return is_string($name) && $name !== '' && strlen($name) <= 1000 && mb_check_encoding($name, 'UTF-8')
        && preg_match('/[\x00-\x1f\x7f"\\\\]/u', $name) !== 1;
}}

if (!function_exists('modern_special_move')) {
/**
 * A folder was renamed ($new a string) or deleted ($new null): update the roles that point at it or below it
 * (a rename moves the whole subtree). Roles read with isset, because Cypht's own migration can drop entries.
 * @param array $entry special_imap_folders[server_id]
 */
function modern_special_move(array $entry, $old, $new, $delim) {
    foreach (modern_special_roles() as $role) {
        $path = isset($entry[$role]) && is_string($entry[$role]) ? $entry[$role] : '';
        if ($path === '') { continue; }
        if ($path === $old) { $entry[$role] = $new ?? ''; }
        elseif ($delim !== '' && strpos($path, $old . $delim) === 0) { $entry[$role] = $new === null ? '' : $new . substr($path, strlen($old)); }
    }
    return $entry;
}}

if (!function_exists('modern_subscribed_set')) {
/**
 * The subscribed folder names as path => true, from one LSUB. Cypht's own get_folders(true) reads the wrong name for a
 * subscribed folder that has children when the delimiter is not "." (upstream F16), so it is not used here.
 * INBOX always counts as subscribed (as in Cypht).
 */
function modern_subscribed_set($mailbox) {
    $set = ['INBOX' => true];
    $conn = $mailbox->get_connection();
    if (!is_object($conn)) { return $set; }
    $conn->send_command("LSUB \"\" \"*\"\r\n");
    foreach ((array) $conn->get_response(false, true) as $vals) {
        if (!is_array($vals) || !in_array('LSUB', $vals, true)) { continue; }
        $name = mb_convert_encoding((string) end($vals), 'UTF-8', 'UTF7-IMAP');
        if ($name !== '' && $name !== '*') { $set[$name] = true; }
    }
    return $set;
}}

if (!function_exists('modern_folder_counts')) {
/**
 * Unread and total counts for many folders in one round trip: every STATUS is sent at once, then the replies are read.
 * @param object $conn Cypht's IMAP connection (Hm_IMAP)
 * @param array $paths folder paths
 * @return array<string, array{unseen: mixed, messages: mixed}> path => counts; a folder the server refuses is left out
 */
function modern_folder_counts($conn, array $paths) {
    return (function () use ($paths) {
        $by_name = [];
        $commands = [];
        foreach ($paths as $path) {
            $path = (string) $path;
            if (!modern_mailbox_name_ok($path)) { continue; }   // the name goes inside quotes
            $name = $this->utf7_encode($path);
            $by_name[strcasecmp($name, 'INBOX') === 0 ? 'INBOX' : $name] = $path;
            $commands[] = 'STATUS "' . $name . "\" (UNSEEN MESSAGES)\r\n";
        }
        if (!$commands) { return []; }
        foreach ($commands as $c) { $this->send_command($c); }
        // get_response() reads up to the LAST tag sent, so one call collects every reply.
        // Assumes in-order replies, as servers send them for STATUS; read tag by tag if one does not.
        $out = [];
        foreach ($this->get_response(false, true) ?: [] as $row) {
            if (!is_array($row) || ($row[0] ?? '') !== '*' || mb_strtoupper((string) ($row[1] ?? '')) !== 'STATUS') { continue; }
            $name = (string) ($row[2] ?? '');
            if (strcasecmp($name, 'INBOX') === 0) { $name = 'INBOX'; }
            if (!isset($by_name[$name])) { continue; }
            $s = $this->parse_status_response([$row]);
            // parse_status_response() signals a missing value with false, and modern_build_folders treats isset(false) as set.
            $out[$by_name[$name]] = [
                'unseen' => ($s['unseen'] ?? null) === false ? null : ($s['unseen'] ?? null),
                'messages' => ($s['messages'] ?? null) === false ? null : ($s['messages'] ?? null),
            ];
        }
        return $out;
    })->call($conn);
}}

if (!function_exists('modern_only_subscribed')) {
/** Keep the subscribed folders, INBOX, and the parents of subscribed folders (so the tree keeps its shape). */
function modern_only_subscribed(array $list, array $subscribed) {
    $keep = [];
    foreach ($list as $key => $f) {
        $path = is_array($f) ? (string) ($f['name'] ?? $key) : (string) $key;
        $delim = is_array($f) ? (string) ($f['delim'] ?? '') : '';
        $hit = isset($subscribed[$path]) || strcasecmp($path, 'INBOX') === 0;
        if (!$hit && $delim !== '') {
            foreach ($subscribed as $s => $_) { if (strpos((string) $s, $path . $delim) === 0) { $hit = true; break; } }
        }
        if ($hit) { $keep[$key] = $f; }
    }
    return $keep;
}}

if (!function_exists('modern_folder_rows')) {
/**
 * The folder list for the Folders screen, as an allow-list: no raw server data goes through.
 * @param array $list       Cypht's folder list (path => details), one LIST "*"
 * @param array $subscribed path => true for the subscribed folders
 * @param array $roles      path => role (modern_role_map)
 * @param array $sieve      path => true for folders a Sieve filter uses
 */
function modern_folder_rows(array $list, array $subscribed, array $roles, array $sieve) {
    $rows = [];
    foreach ($list as $key => $f) {
        if (!is_array($f)) { continue; }
        $path = modern_str($f['name'] ?? $key, 1000);
        if ($path === '') { continue; }
        $parent = modern_str($f['parent'] ?? '', 1000);
        $role = $roles[$path] ?? null;
        $rows[] = [
            'hex' => bin2hex($path),
            'name' => modern_str($f['basename'] ?? $path, 200),
            'parent_hex' => $parent === '' ? null : bin2hex($parent),
            'delim' => modern_str($f['delim'] ?? '', 4),
            'noselect' => !empty($f['noselect']),
            'subscribed' => isset($subscribed[$path]),
            'special' => in_array($role, ['sent', 'drafts', 'trash', 'archive', 'junk'], true) ? $role : null,
            'sieve_used' => isset($sieve[$path]),
        ];
    }
    return $rows;
}}

if (!function_exists('modern_folder_error')) {
/** Error codes the folder endpoints may return; anything else is "unavailable". */
function modern_folder_error($e) {
    return in_array($e, ['bad_name', 'exists', 'inbox', 'into_itself', 'account_unavailable', 'not_found', 'sieve_used', 'sieve_unavailable'], true) ? $e : 'unavailable';
}}

if (!function_exists('modern_sieve_linked')) {
/**
 * Folders that Cypht's Sieve filters use (move or copy), as raw names. [] when Sieve is not in use for the account;
 * null when it should be but the filters can't be read (the caller must then not delete anything).
 * @param object $module a handler module (Cypht's helper reads its config and user settings)
 */
function modern_sieve_linked($module, $sid) {
    if (!$module->module_is_supported('sievefilters')) { return []; }
    // Cypht loads a module's functions only for pages that register one of its handlers.
    if (!function_exists('get_sieve_linked_mailbox') && defined('APP_PATH')) {
        foreach (['hm-sieve.php', 'functions.php'] as $f) { if (is_file(APP_PATH . 'modules/sievefilters/' . $f)) { require_once APP_PATH . 'modules/sievefilters/' . $f; } }
    }
    if (!function_exists('get_sieve_linked_mailbox')
        || !$module->user_config->get('enable_sieve_filter_setting', defined('DEFAULT_ENABLE_SIEVE_FILTER') ? DEFAULT_ENABLE_SIEVE_FILTER : false)) { return []; }
    $servers = $module->user_config->get('imap_servers', []);   // the stored account, like Cypht's own check (dump() has no password)
    $account = is_array($servers) ? ($servers[$sid] ?? null) : null;
    if (!is_array($account) || empty($account['sieve_config_host'])) { return []; }
    try { $linked = get_sieve_linked_mailbox($account, $module); } catch (Throwable $e) { return null; }
    return is_array($linked) ? array_values($linked) : null;
}}

if (!function_exists('modern_setting_on')) {
/** A stored checkbox setting is on when truthy: Cypht's own page stores "1", Modern stores true. */
function modern_setting_on($v) { return !empty($v); }}

if (!function_exists('modern_special_apply')) {
/** New special_imap_folders after $fn changed one account's roles, or null when nothing changes. Touches only [sid][role]. */
function modern_special_apply(array $all, $sid, callable $fn) {
    $entry = is_array($all[$sid] ?? null) ? $all[$sid] : null;
    if ($entry === null) { $entry = array_fill_keys(modern_special_roles(), ''); }
    $new = $fn($entry);
    if ($new === $entry && isset($all[$sid])) { return null; }
    $all[$sid] = $new;
    return $all;
}}

if (!function_exists('modern_delete_blocked')) {
/** Why a delete must not go ahead: 'sieve_unavailable' (Sieve unreadable) or 'sieve_used' (a filter uses the folder or one below it); null when free. */
function modern_delete_blocked($linked, $folder, $delim) {
    if (!is_array($linked)) { return 'sieve_unavailable'; }
    foreach ($linked as $path) {
        if (is_string($path) && ($path === $folder || ($delim !== '' && strpos($path, $folder . $delim) === 0))) { return 'sieve_used'; }
    }
    return null;
}}

if (!function_exists('modern_sig_kind')) {
/**
 * Signatures. Cypht keeps one 'sig' per profile with no format marker: HTML (already
 * purified) if the compose setting was HTML when it was saved, raw text otherwise. We tell them apart
 * by whether the text contains any tag Cypht's signature allow-list permits.
 */
function modern_sig_kind($sig) {
    return preg_match('#</?(?:b|strong|i|em|u|s|strike|br|p|div|span|font|a|ul|ol|li|blockquote)\b[^>]*>#i', (string) $sig) === 1 ? 'html' : 'text';
}}

if (!function_exists('modern_html_to_text')) {
/** Plain-text version of a (purified) HTML signature: line breaks kept, tags dropped, entities decoded. */
function modern_html_to_text($html) {
    $t = preg_replace('#<br\s*/?>#i', "\n", (string) $html);
    $t = preg_replace('#<li\b[^>]*>#i', '- ', $t);
    $t = preg_replace('#</(?:p|div|li|blockquote|ul|ol)>#i', "\n", $t);
    $t = html_entity_decode(strip_tags($t), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $t = preg_replace("/[ \t]+\n/", "\n", str_replace("\u{00a0}", ' ', $t));
    return trim(preg_replace("/\n{3,}/", "\n\n", $t), "\n");
}}

if (!function_exists('modern_sig_views')) {
/**
 * What the client gets for a stored signature: its kind, safe HTML and plain text. The client never
 * receives the raw stored value: HTML goes through Cypht's own purifier, text is escaped here.
 */
function modern_sig_views($sig, ?callable $purify = null) {
    $sig = str_replace(["\r\n", "\r"], "\n", modern_str($sig, 20000));
    $empty = ['sig_kind' => 'text', 'sig_html' => '', 'sig_text' => ''];
    if (trim($sig) === '') { return $empty; }
    if (modern_sig_kind($sig) === 'html') {
        $html = $purify ? (string) $purify($sig) : htmlspecialchars(strip_tags($sig), ENT_QUOTES, 'UTF-8');
        if (trim(modern_html_to_text($html)) === '') { return ['sig_kind' => 'html'] + $empty; }
        return ['sig_kind' => 'html', 'sig_html' => $html, 'sig_text' => modern_html_to_text($html)];
    }
    // Text we saved has < and > as entities (so it is never read as HTML): undo only those.
    $text = trim(str_replace(['&lt;', '&gt;'], ['<', '>'], $sig), "\n");
    return ['sig_kind' => 'text', 'sig_html' => nl2br(htmlspecialchars($text, ENT_QUOTES, 'UTF-8'), false), 'sig_text' => $text];
}}

if (!function_exists('modern_sig_for_storage')) {
/**
 * A signature edited in the new interface, in the form classic Cypht would have stored it for the
 * current compose setting: HTML mode, purified with Cypht's own allow-list; text mode, plain text with
 * newlines, where only < and > become entities (both of Cypht's insert paths then show them as typed
 * and neither can treat them as markup). Returns null if too long.
 */
function modern_sig_for_storage($input, $html_mode, ?callable $purify = null) {
    if (!is_string($input) || !mb_check_encoding($input, 'UTF-8')) { return null; }
    $input = str_replace(["\r\n", "\r"], "\n", $input);
    $input = preg_replace('/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u', '', $input);
    if ($html_mode) {
        if (strlen($input) > 20000) { return null; }
        $html = $purify ? (string) $purify($input) : '';
        return trim(strip_tags($html)) === '' ? '' : $html;
    }
    if (mb_strlen($input) > 10000) { return null; }
    return str_replace(['<', '>'], ['&lt;', '&gt;'], trim($input, "\n"));
}}

if (!function_exists('modern_purifier')) {
/** Cypht's own signature sanitiser (profiles module), when loaded. */
function modern_purifier() {
    return function_exists('purify_html_sig') ? 'purify_html_sig' : null;
}}

if (!function_exists('modern_sig_mode')) {
/** True when Cypht's compose setting is HTML, which is when Cypht stores signatures as HTML. */
function modern_sig_mode($user_config) {
    $default = defined('DEFAULT_SMTP_COMPOSE_TYPE') ? DEFAULT_SMTP_COMPOSE_TYPE : 0;
    return (int) $user_config->get('smtp_compose_type_setting', $default) === 1;
}}

if (!function_exists('modern_part_name')) {
/** Display name of a message part, as the attachment list shows it. */
function modern_part_name($part) {
    $fa = is_array($part['file_attributes'] ?? null) ? $part['file_attributes'] : [];
    $disp = is_array($part['disposition'] ?? null) ? $part['disposition'] : [];
    $name = modern_attr_filename($fa) ?: modern_attr_filename($disp) ?: modern_attr_filename($part['attributes'] ?? []);
    return modern_decode_header($name !== '' ? $name : 'attachment');
}}

if (!function_exists('modern_parse_message_ids')) {
/** A comma-free list of Message-IDs ("<a@b> <c@d>"), each <…> with no quotes, spaces or backslashes; ≤ 20. */
function modern_parse_message_ids($v) {
    if (!is_string($v) || strlen($v) > 20000) { return null; }
    $ids = preg_split('/\s+/', trim($v), -1, PREG_SPLIT_NO_EMPTY);
    if (!$ids || count($ids) > 20) { return null; }
    foreach ($ids as $id) { if (preg_match('/^<[^<>\s"\\\\]{1,900}>$/D', $id) !== 1) { return null; } }
    return array_values(array_unique($ids));
}}

if (!function_exists('modern_contact_rows')) {
/** Contacts as {name, email} rows: valid addresses only, no duplicates, at most 10. */
function modern_contact_rows($contacts) {
    $out = []; $seen = [];
    foreach ((array) $contacts as $c) {
        if (is_array($c) && isset($c[1]) && is_object($c[1])) { $c = $c[1]; }   // Cypht's search gives [id, contact]
        $email = is_object($c) && method_exists($c, 'value') ? $c->value('email_address') : ($c['email_address'] ?? '');
        $name = is_object($c) && method_exists($c, 'value') ? $c->value('display_name') : ($c['display_name'] ?? '');
        $email = modern_str($email, 254);
        if (filter_var($email, FILTER_VALIDATE_EMAIL) === false || isset($seen[mb_strtolower($email)])) { continue; }
        $seen[mb_strtolower($email)] = true;
        $out[] = ['name' => preg_replace('/[\x00-\x1f\x7f"<>]/u', '', modern_str($name, 200)), 'email' => $email];
        if (count($out) >= 10) { break; }
    }
    return $out;
}}

if (!function_exists('modern_valid_until')) {
/** A snooze time: YYYYMMDDHHMM in UTC, a real date, in the future and within a year. */
function modern_valid_until($v, $now) {
    if (!is_string($v) || preg_match('/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/D', $v, $m) !== 1) { return false; }
    if (!checkdate((int) $m[2], (int) $m[3], (int) $m[1]) || (int) $m[4] > 23 || (int) $m[5] > 59) { return false; }
    $t = gmmktime((int) $m[4], (int) $m[5], 0, (int) $m[2], (int) $m[3], (int) $m[1]);
    return $t > $now && $t <= $now + 366 * 86400;
}}

if (!function_exists('modern_valid_schedule')) {
/**
 * Send later: empty (a normal draft), or a UTC time YYYY-MM-DDTHH:MM:00Z, in the future and within a
 * year. Not supported with Bcc recipients.
 */
function modern_valid_schedule($v, $bcc, $now) {
    if ($v === '' || $v === null) { return true; }
    if (!is_string($v) || preg_match('/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):00Z$/D', $v, $m) !== 1) { return false; }
    if (trim((string) $bcc) !== '') { return false; }
    return modern_valid_until($m[1] . $m[2] . $m[3] . $m[4] . $m[5], $now);
}}


if (!function_exists('modern_is_unsaved')) {
/** True when the session holds settings changes that are not saved to storage (one source for settings and accounts). */
function modern_is_unsaved($changed) {
    return count((array) $changed) > 0;
}}

if (!function_exists('modern_save_error')) {
/** The only error codes "Save now" ever returns; anything else becomes `storage`. */
function modern_save_error($code) {
    return in_array($code, ['wrong_password', 'locked', 'storage', 'conflict', 'recover'], true) ? $code : 'storage';
}}

if (!class_exists('Modern_Lockout')) {
/**
 * The sign-in lockout of Cypht's optional brute_force module set, applied to password checks inside a session.
 * Same keys, limits and config values as its check/track handlers, so failures here and at sign-in add up.
 * Does nothing when the set is not enabled.
 * A tracker or database failure leaves the password check open, as at sign-in: there the tracker reads
 * "not locked" and records nothing.
 */
class Modern_Lockout {
    private $tracker = null;
    private $keys = [];
    private $config;

    public function __construct($config, $enabled, $user, $ip) {
        if (!$enabled || !class_exists('Hm_Brute_Force_Tracker')) { return; }
        try {
            $t = new Hm_Brute_Force_Tracker($config);
            $this->keys = [$t->make_key('ip', (string) $ip), $t->make_key('user', trim((string) $user))];
            $this->config = $config;
            $this->tracker = $t;
        } catch (Throwable $e) { $this->tracker = null; }
    }

    public function locked() {
        if (!$this->tracker) { return false; }
        $max = (int) $this->config->get('brute_force_max_attempts', 5);
        try {
            foreach ($this->keys as $key) { if ($this->tracker->is_locked($key, $max)) { return true; } }
        } catch (Throwable $e) {}
        return false;
    }

    /** Count a wrong password, or clear the counters after a right one. */
    public function record($right) {
        if (!$this->tracker) { return; }
        $max = (int) $this->config->get('brute_force_max_attempts', 5);
        $duration = (int) $this->config->get('brute_force_lockout_duration', 900);
        try {
            $this->tracker->clean_expired($duration);
            if ($right) { $this->tracker->clear_many($this->keys); }
            else { $this->tracker->record_failures($this->keys, $max, $duration); }
        } catch (Throwable $e) {}
    }
}}

if (!function_exists('modern_save_result')) {
/** The whole response of ajax_modern_save: {ok:true} or {ok:false, error}. Nothing else, ever. */
function modern_save_result($error = null) {
    return $error === null ? ['ok' => true] : ['ok' => false, 'error' => modern_save_error($error)];
}}

if (!function_exists('modern_save_verify')) {
/**
 * Read back after a save to confirm that the write happened.
 * @param string|null $before the stored row before the write (null when none)
 * @param string|null $after the stored row now
 * @param callable $decode row => the settings array, or false when it does not decrypt with the given password
 * @return bool true only when the row is not empty, differs from before, and decrypts to an array
 */
function modern_save_verify($before, $after, callable $decode) {
    if (!is_string($after) || trim($after) === '') { return false; }
    if ($before !== null && $after === $before) { return false; }
    return is_array($decode($after));
}}

if (!function_exists('modern_save_blocked')) {
/** Saving would overwrite a stored row this session could not read (password changed: Cypht offers Recover Settings). No force. */
function modern_save_blocked($before, callable $decode, $recover_offered) {
    if ($recover_offered) { return true; }
    return is_string($before) && trim($before) !== '' && !is_array($decode($before));
}}

if (!function_exists('modern_forget_row_tag')) {
/** Cypht's own save page may write the row (or another session may have): this session no longer knows the stored version, so conflict detection is off until its next Modern save. */
function modern_forget_row_tag($session) {
    $session->set('modern_row_tag', null);
}}

if (!function_exists('modern_row_tag')) {
/** Version tag of a stored row: changes whenever another session saves. No row and an empty row are the same version. */
function modern_row_tag($row) {
    return hash('sha256', (string) $row);
}}

if (!function_exists('modern_save_conflict')) {
/** A session that last saw (or wrote) tag $known conflicts when the stored row has another tag. No known tag: no check possible. */
function modern_save_conflict($known, $stored_row) {
    return is_string($known) && $known !== '' && $known !== modern_row_tag($stored_row);
}}

if (!function_exists('modern_read_stored_row')) {
/** The stored settings string for a user (DB row or file), or null. Reads through its own handle, never through the config object. */
function modern_read_stored_row($user_config, $site_config, $user) {
    if ($user_config instanceof Hm_User_Config_DB) {
        $dbh = Hm_DB::connect($site_config);
        $row = $dbh ? Hm_DB::execute($dbh, 'select settings from hm_user_settings where username=?', [$user]) : false;
        return is_array($row) && isset($row['settings']) && is_string($row['settings']) ? $row['settings'] : null;
    }
    if ($user_config instanceof Hm_User_Config_File) {
        $path = $user_config->get_path($user);
        $data = is_readable($path) ? file_get_contents($path) : false;
        return is_string($data) ? $data : null;
    }
    return null;
}}

if (!function_exists('modern_return_target')) {
/**
 * Where a good save on ?page=save sends the browser back to. The value is request input that ends up in a
 * Location header, so only a same-page query of plain characters is accepted; anything else is the new interface.
 */
function modern_return_target($v) {
    if (is_string($v) && strlen($v) <= 1000
        && preg_match('/\A\?page=([a-z0-9_]+)((?:&[a-z0-9_]+=[A-Za-z0-9_.~%+*,:@-]*)*)\z/', $v, $m)
        && !in_array($m[1], ['save', 'logout'], true) && strpos($m[1], 'ajax_') !== 0
        && strpos($m[2], '&page=') === false            // PHP keeps the last one, so a second page= would win
        && !preg_match('/%([01][0-9a-f]|7f)/i', $v)) {  // encoded control characters
        return $v;
    }
    return '?page=modern';
}}

if (!function_exists('modern_lands_new')) {
/**
 * Send a signed-in visit to the bare address to the new interface? Only when the operator chose it, and only
 * with no query at all: ?page=home stays classic, and OAuth returns to the bare path with a query.
 */
function modern_lands_new($setting, $method, $type, $uri) {
    return $setting === '?page=modern' && $method === 'GET' && $type === 'HTTP'
        && is_string($uri) && $uri !== '' && strpos($uri, '?') === false;
}}
