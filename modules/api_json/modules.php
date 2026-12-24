<?php

/**
 * Handler and output modules for api_json. Logic lives in functions.php.
 */

if (!defined('DEBUG_MODE')) { die(); }

require_once __DIR__ . '/functions.php';

/**
 * Runs right after Cypht's login handler on every ajax_modern_* page.
 * On failure it halts the pipeline, so no mailbox is opened.
 */
class Hm_Handler_modern_guard extends Hm_Handler_Module {
    public function process() {
        $srv = $this->request->server;
        $post = $this->request->post;
        $has_key = is_array($post) && array_key_exists('hm_page_key', $post) && is_string($post['hm_page_key']);
        $valid = $has_key && Hm_Request_Key::validate($post['hm_page_key']);
        $host = $srv['HTTP_X_FORWARDED_HOST'] ?? ($srv['HTTP_HOST'] ?? '');
        $host = trim(explode(',', (string) $host)[0]);
        $reason = modern_guard_check($this->request->method, $has_key, $valid,
            $srv['HTTP_ORIGIN'] ?? null, $srv['HTTP_REFERER'] ?? null, $host);
        if ($reason === null && !modern_valid_args(is_array($post) ? $post : [], $this->page)) {
            $reason = 'args';
        }
        if ($reason !== null || !$this->session->is_active()) {
            Hm_Debug::add('api_json request refused: ' . ($reason ?? 'session'), 'warning');
            // Cypht's halt protocol: output modules are skipped and the AJAX
            // response becomes {"status": ajax_halt_status}.
            $this->out('ajax_halt_status', $reason === 'args' ? 'modern_bad_request' : 'modern_forbidden');
            $this->halt();
        }
    }
}

/**
 * Accounts with their folder trees and unread counts.
 * Reads only servers already in the user's config (loaded by load_imap_servers_from_config).
 */
class Hm_Handler_modern_accounts extends Hm_Handler_Module {
    const MAX_STATUS_FOLDERS = 100;

    public function process() {
        $post = $this->request->post;
        $accounts = [];
        // Names gives skeleton accounts (folders read per account right after); one id reads only that account.
        $names_only = ($post['modern_action'] ?? null) === 'names';
        $only_id = array_key_exists('imap_server_id', $post) ? $post['imap_server_id'] : null;
        foreach (Hm_IMAP_List::dump() as $id => $server) {
            if ($names_only) {
                $accounts[] = modern_build_account($id, is_array($server) ? $server : [], [], true) + ['loading' => true];
                continue;
            }
            if ($only_id !== null && (string) $id !== $only_id) { continue; }   // PHP makes an all-digit key an int
            $mailbox = Hm_IMAP_List::get_connected_mailbox($id, $this->cache);
            $connected = $mailbox && $mailbox->authed();
            $folders = [];
            if ($connected) {
                $list = $mailbox->get_folders(false) ?: [];
                if (modern_setting_on($this->user_config->get('only_subscribed_folders_setting', false))) {   // the "only subscribed" setting
                    $list = modern_only_subscribed((array) $list, modern_subscribed_set($mailbox));
                }
                $status = [];
                $paths = [];
                $n = 0;
                foreach ($list as $path => $f) {
                    if (++$n > self::MAX_STATUS_FOLDERS) { break; }
                    if (!empty($f['noselect'])) { continue; }
                    $paths[] = $path;
                }
                // IMAP answers every STATUS in one round trip; other mailbox types keep per-folder reads.
                if ($mailbox->is_imap()) {
                    $status = modern_folder_counts($mailbox->get_connection(), $paths);
                } else {
                    foreach ($paths as $path) {
                        $s = $mailbox->get_folder_status($path, false);
                        if (is_array($s)) {
                            $status[$path] = ['unseen' => $s['unseen'] ?? null, 'messages' => $s['messages'] ?? null];
                        }
                    }
                }
                $user_special = $this->user_config->get('special_imap_folders', []);
                $roles = modern_role_map(
                    (array) ($mailbox->get_special_use_mailboxes() ?: []),
                    (array) ($user_special[$id] ?? [])
                );
                $folders = modern_build_folders($list, $status, $roles);
            }
            $accounts[] = modern_build_account($id, is_array($server) ? $server : [], $folders, $connected);
        }
        $this->out('modern_accounts', modern_order_accounts($accounts, $this->user_config->get('modern_account_order', [])));
        $this->out('modern_unsaved', modern_is_unsaved($this->session->get('changed_settings', [])));
    }
}

/**
 * One page of a message list, merged newest-first across sources (accounts/folders).
 * Paging is per-source offsets carried in an opaque cursor, so no mail is skipped
 * and busy accounts cannot crowd out quiet ones.
 */
class Hm_Handler_modern_list_page extends Hm_Handler_Module {
    const DEFAULT_LIMIT = 50;

    public function process() {
        $post = $this->request->post;
        $path = (string) ($post['list_path'] ?? '');
        $limit = isset($post['modern_limit']) ? (int) $post['modern_limit'] : self::DEFAULT_LIMIT;
        $offsets = modern_cursor_decode($post['modern_cursor'] ?? '') ?? [];
        $filter = modern_list_filter($path);

        if (preg_match('/^imap_([A-Za-z0-9_-]{1,64})_((?:[0-9a-fA-F]{2})+)$/D', $path, $m)) {
            if (!Hm_IMAP_List::dump($m[1])) {
                $this->out('modern_list', ['messages' => [], 'next_cursor' => null, 'total' => 0]);
                return;
            }
            $sources = [['id' => $m[1], 'folder' => mb_strtolower($m[2])]];
        } else {
            $sources = imap_data_sources($this->user_config->get('custom_imap_sources', []));
        }

        $pages = [];
        foreach ($sources as $src) {
            $key = $src['id'] . ':' . mb_strtolower($src['folder']);
            if (isset($pages[$key])) { continue; }
            $offset = $offsets[$key] ?? 0;
            $mailbox = Hm_IMAP_List::get_connected_mailbox($src['id'], $this->cache);
            if (!$mailbox || !$mailbox->authed()) {
                $pages[$key] = ['offset' => $offset, 'total' => 0, 'rows' => [], 'error' => true];
                continue;
            }
            $folder = hex2bin($src['folder']);
            list($total, $msgs) = $mailbox->get_messages($folder, 'ARRIVAL', true, $filter, $offset, $limit);
            list($previews, $tags, $flags) = $this->previews($mailbox, $folder, array_map(fn ($x) => $x['uid'] ?? '', $msgs ?: []));
            $rows = [];
            foreach (($msgs ?: []) as $msg) {
                $msg['server_id'] = $src['id'];
                $msg['folder'] = mb_strtolower($src['folder']);
                $msg['preview_msg'] = $previews[(string) ($msg['uid'] ?? '')] ?? '';
                $msg['flags'] = $flags[(string) ($msg['uid'] ?? '')] ?? ($msg['flags'] ?? '');   // Cypht's own string joins flags and keywords
                $row = modern_normalize_list_message($msg);
                $row['tags'] = $tags[(string) ($msg['uid'] ?? '')] ?? [];
                $rows[] = $row;
            }
            $pages[$key] = ['offset' => $offset, 'total' => (int) $total, 'rows' => modern_sort_messages($rows)];
        }
        $merged = modern_merge_page($pages, $limit);
        $this->out('modern_list', [
            'messages' => $merged['messages'],
            'next_cursor' => $merged['has_more'] ? modern_cursor_encode($merged['offsets']) : null,
            'total' => $merged['total'],
            'unavailable' => array_values(array_map(fn ($k) => explode(':', $k)[0], array_keys(array_filter($pages, fn ($p) => !empty($p['error']))))),
        ]);
    }

    /** Server-generated previews (RFC 8970 PREVIEW) where advertised; nothing otherwise. */
    private function previews($mailbox, $folder, array $uids) { return modern_fetch_extras($mailbox, $folder, $uids); }
}

/** Server previews (RFC 8970) and flags for these UIDs in one FETCH. Returns [previews, tags, flags]. */
function modern_fetch_extras($mailbox, $folder, array $uids) {
    $uids = array_values(array_filter($uids, fn ($u) => preg_match('/^\d+$/D', (string) $u)));
    if (!$uids || !$mailbox->is_imap()) { return [[], [], []]; }
    $conn = $mailbox->get_connection();
    if (!$conn || !$mailbox->select_folder($folder)) { return [[], [], []]; }
    $preview = $conn->is_supported('PREVIEW');
    $conn->send_command('UID FETCH ' . implode(',', $uids) . ($preview ? " (UID FLAGS PREVIEW)\r\n" : " (UID FLAGS)\r\n"));
    $res = $conn->get_response(false, true) ?: [];
    return [$preview ? modern_parse_preview_rows($res) : [], modern_parse_flag_rows($res), modern_parse_flag_rows($res, true)];
}

/**
 * Mark messages read, unread, flagged or unflagged. Only on the user's own accounts.
 */
class Hm_Handler_modern_flag extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $id = $post['imap_server_id'];
        $ok = false;
        if (Hm_IMAP_List::dump($id)) {
            $mailbox = Hm_IMAP_List::get_connected_mailbox($id, $this->cache);
            if ($mailbox && $mailbox->authed()) {
                $res = $mailbox->message_action(hex2bin($post['folder']), mb_strtoupper($post['modern_action']), explode(',', $post['modern_uids']));
                $ok = !empty($res['status']);
            }
        }
        $this->out('modern_flag', ['ok' => $ok]);
    }
}

/** Base for the JSON outputs: one `modern` key holding a JSON string. */
abstract class Hm_Output_modern_base extends Hm_Output_Module {
    protected function emit(array $payload) {
        $payload['v'] = MODERN_API_VERSION;
        $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_PARTIAL_OUTPUT_ON_ERROR);
        $this->out('modern', $json === false ? '{"v":1,"error":"encode"}' : $json);
    }
}

class Hm_Output_modern_accounts_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit(['accounts' => $this->get('modern_accounts', []), 'unsaved' => $this->get('modern_unsaved', false) === true]);
    }
}

class Hm_Output_modern_list_json extends Hm_Output_modern_base {
    protected function output() {
        $list = $this->get('modern_list', ['messages' => [], 'next_cursor' => null, 'total' => 0]);
        $list['count'] = count($list['messages']);
        $this->emit($list);
    }
}

class Hm_Output_modern_flag_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit($this->get('modern_flag', ['ok' => false]));
    }
}

/** Preview lines for messages already on screen: the first 16 KB of each message, read-only
 * (BODY.PEEK, so nothing is marked read). The page closes the session before this handler: the slow
 * request never holds up other requests, and this handler writes nothing to the session. */
class Hm_Handler_modern_previews extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $previews = [];
        if (Hm_IMAP_List::dump($post['imap_server_id'])) {
            $mailbox = Hm_IMAP_List::get_connected_mailbox($post['imap_server_id'], $this->cache);
            if ($mailbox && $mailbox->authed() && $mailbox->is_imap() && $mailbox->select_folder(hex2bin($post['folder']))) {
                $conn = $mailbox->get_connection();
                $conn->send_command('UID FETCH ' . $post['modern_uids'] . " (UID BODY.PEEK[HEADER.FIELDS (CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.16384>)\r\n");
                $previews = modern_parse_body_rows($conn->get_response(false, true) ?: []);
            }
        }
        // An object even when empty or with numeric keys.
        $this->out('modern_previews', ['previews' => (object) $previews]);
    }
}
class Hm_Output_modern_previews_json extends Hm_Output_modern_base {
    protected function output() {
        $d = $this->get('modern_previews', []);
        $this->emit(['previews' => (object) ($d['previews'] ?? [])]);
    }
}

/**
 * Runs after Cypht's imap_message_content. With MODERN_TRUSTED_AUTHSERV set, reads the same headers
 * again undecoded and decides whether the sender is verified. Accounts that aren't IMAP never are.
 */
class Hm_Handler_modern_sender_check extends Hm_Handler_Module {
    public function process() {
        $trusted = (string) env('MODERN_TRUSTED_AUTHSERV', '');
        $headers = $this->get('msg_headers', []);
        if (trim($trusted) === '' || !is_array($headers) || !$headers) {
            return;
        }
        $post = $this->request->post;
        $mailbox = Hm_IMAP_List::get_connected_mailbox($post['imap_server_id'], $this->cache);
        if ($mailbox && $mailbox->authed() && $mailbox->is_imap() && $mailbox->select_folder(hex2bin($post['folder']))) {
            $raw = $mailbox->get_connection()->get_message_headers($post['imap_msg_uid'], false, true);
            $shown = modern_parse_address(array_change_key_case($headers, CASE_LOWER)['from'] ?? '')['email'];
            $this->out('modern_sender_verified', modern_sender_verified((array) $raw, $trusted, $shown));
        }
    }
}

class Hm_Output_modern_message_json extends Hm_Output_modern_base {
    protected function output() {
        $headers = $this->get('msg_headers', []);
        if (!is_array($headers) || !$headers) {
            $this->emit(['error' => 'not_found']);
            return;
        }
        $h = array_change_key_case($headers, CASE_LOWER);
        $struct_current = $this->get('msg_struct_current', []);
        $subtype = mb_strtolower(modern_str($struct_current['subtype'] ?? '', 20));
        $text = $this->get('msg_text', '');
        $html = null;
        $plain = null;
        $blocked = 0;
        if ($subtype === 'html') {
            // 1. move remote resources aside, 2. Cypht's sanitiser, 3. HTMLPurifier with images off.
            $safe = modern_block_remote_resources((string) $text, $blocked);
            $safe = sanitize_email_html($safe);
            $html = format_msg_html($safe, false);
        } else {
            $plain = modern_str($text, 2000000);
        }
        $this->emit([
            'message' => [
                'id' => modern_message_id($this->get('msg_server_id'), $this->get('msg_folder'), $this->get('msg_text_uid')),
                'account' => modern_str($this->get('msg_server_id'), 64),
                'folder' => modern_str($this->get('msg_folder'), 512),
                'uid' => modern_str($this->get('msg_text_uid'), 32),
                'subject' => modern_decode_header($h['subject'] ?? ''),
                'from' => modern_parse_address($h['from'] ?? ''),
                'sender_verified' => $this->get('modern_sender_verified') === true,
                'to' => modern_parse_address_list($h['to'] ?? ''),
                'cc' => modern_parse_address_list($h['cc'] ?? ''),
                'reply_to' => modern_parse_address_list($h['reply-to'] ?? ''),
                // Cypht keeps a draft's Bcc in this header.
                'bcc' => modern_parse_address_list($h['bcc'] ?? ($h['x-original-bcc'] ?? '')),
                'in_reply_to' => modern_str($h['in-reply-to'] ?? '', 998),
                'date' => modern_iso_date('', $h['date'] ?? ''),
                'message_id' => modern_str($h['message-id'] ?? '', 998),
                'html' => $html,
                'text' => $plain,
                'remote_resources_blocked' => $blocked,
                'attachments' => modern_collect_attachments($this->get('msg_struct', [])),
            ],
        ]);
    }
}

/**
 * Stricter headers for the client shell than Cypht's defaults: no inline script,
 * no remote anything, and message HTML can only render in a sandboxed srcdoc frame.
 */
class Hm_Handler_modern_page_headers extends Hm_Handler_Module {
    public function process() {
        $headers = $this->get('http_headers', []);
        $headers['Content-Security-Policy'] = modern_shell_csp();
        $headers['Referrer-Policy'] = 'same-origin';
        $headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=(), payment=()';
        $headers['Cross-Origin-Opener-Policy'] = 'same-origin';
        $headers['Cache-Control'] = 'no-store';
        $this->out('http_headers', $headers, false);
    }
}

/** HTML shell of the client. Logged-out users are sent to Cypht's own login page. */
class Hm_Output_modern_shell extends Hm_Output_Module {
    protected function output() {
        if (!$this->get('is_logged')) {
            return '<!DOCTYPE html><meta http-equiv="refresh" content="0;url=?page=home">';
        }
        $assets = modern_read_manifest(__DIR__ . '/assets/app/.vite/manifest.json');
        return modern_shell_html(
            Hm_Request_Key::generate(),
            'modules/api_json/assets/app/',
            $assets,
            $this->get('language', 'en')
        );
    }
}

/**
 * Versions for the profile menu. The running release is Cypht's own CYPHT_VERSION (lib/version.php);
 * the newest release comes from Cypht's version_upgrade_checker, which runs just before this.
 * It comes from outside, so it is validated here before display.
 */
class Hm_Handler_modern_about extends Hm_Handler_Module {
    public function process() {
        $check = !$this->config->get('disable_version_check', false);
        $release = defined('CYPHT_VERSION') ? CYPHT_VERSION : null;
        $about = modern_about($release, $this->get('latest_version'), $check);
        $user = $this->session->get('username', '');
        $about['user'] = is_string($user) ? mb_substr($user, 0, 200) : '';
        $about['pages'] = modern_pages($this->config->get_modules());
        $this->out('modern_about', $about);
    }
}

class Hm_Output_modern_about_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit($this->get('modern_about', ['error' => 'unavailable']));
    }
}

/**
 * Image proxy. Fetches the remote images of one message on the server, so the
 * sender never sees your IP address. The client only names the message; the addresses come from
 * the message itself, so this can't be used to fetch arbitrary URLs. Each fetch: public addresses
 * only (DNS checked and pinned, no redirects), raster images only, size and time limits.
 */
class Hm_Handler_modern_images extends Hm_Handler_Module {
    const MAX_IMAGES = 30, MAX_BYTES = 3145728, MAX_TOTAL = 12582912, BUDGET = 20;

    public function process() {
        $struct = $this->get('msg_struct_current', []);
        $subtype = is_array($struct) ? mb_strtolower((string) ($struct['subtype'] ?? '')) : '';
        $urls = [];
        $n = 0;
        if ($subtype === 'html') { modern_block_remote_resources((string) $this->get('msg_text', ''), $n, $urls); }
        $images = [];
        $total = 0;
        $start = time();
        foreach (array_slice($urls, 0, self::MAX_IMAGES, true) as $i => $url) {
            if (time() - $start > self::BUDGET || $total > self::MAX_TOTAL) { break; }
            $bytes = modern_image_fetch($url, self::MAX_BYTES);
            $mime = $bytes === null ? null : modern_image_sniff($bytes);
            if ($mime === null) { $images[] = ['i' => $i, 'ok' => false]; continue; }
            $total += strlen($bytes);
            $images[] = ['i' => $i, 'ok' => true, 'src' => 'data:' . $mime . ';base64,' . base64_encode($bytes)];
        }
        $this->out('modern_images', ['images' => $images, 'count' => count($urls)]);
    }

}

class Hm_Output_modern_images_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit($this->get('modern_images', ['error' => 'not_found']));
    }
}

/**
 * Save now: write the session's settings to storage with the user's password, then read the row back.
 * The password goes straight to Cypht's own auth and save; it is never stored, logged, echoed or put in Hm_Debug.
 */
class Hm_Handler_modern_save extends Hm_Handler_Module {
    public function process() {
        $pass = (string) ($this->request->post['modern_pass'] ?? '');
        $force = ($this->request->post['modern_force'] ?? '') === '1';
        $load = ($this->request->post['modern_load'] ?? '') === '1';
        $this->out('modern_save', modern_save_result($this->run($pass, $force, $load)));
        unset($pass);
    }

    /** @return string|null null on success, else an error code */
    private function run($pass, $force, $load) {
        $user = $this->session->get('username', false);
        $uc = $this->user_config;
        if (!is_string($user) || $user === '' || !$this->session->get('user_data', [])
            || !($uc instanceof Hm_User_Config_DB || $uc instanceof Hm_User_Config_File)) { return 'storage'; }
        $lock = new Modern_Lockout($this->config, $this->module_is_supported('brute_force'), $user, $this->request->server['REMOTE_ADDR'] ?? '');
        if ($lock->locked()) { return 'locked'; }
        $right = $this->session->auth($user, $pass);
        $lock->record($right);
        if (!$right) { return 'wrong_password'; }
        if (!$load && json_encode($uc->dump()) === false) { return 'storage'; }   // Bad UTF-8 would be saved as unreadable data
        $before = modern_read_stored_row($uc, $this->config, $user);
        $crypt = crypt_state($this->config);
        $decode = function ($row) use ($pass, $crypt, $uc) { return $uc->decode($crypt ? Hm_Crypt::plaintext($row, $pass) : $row); };
        // The stored row does not open with this password (mail password changed): saving would destroy it. Force cannot override.
        if (modern_save_blocked($before, $decode, $this->session->get('load_recover_options', false))) { return 'recover'; }
        if ($load) { return $this->load($user, $pass, $before); }
        if (!$force && modern_save_conflict($this->session->get('modern_row_tag', null), $before)) { return 'conflict'; }
        try { $uc->save($user, $pass); } catch (Throwable $e) { return 'storage'; }
        $after = modern_read_stored_row($uc, $this->config, $user);
        if (!modern_save_verify($before, $after, $decode)) { return 'storage'; }
        $this->session->set('changed_settings', []);
        $this->session->set('modern_row_tag', modern_row_tag($after));
        return null;
    }

    /**
     * Replace the session's settings with the stored ones. Writes nothing to storage, and changes nothing
     * in the session unless the row opened.
     * @param string|null $before the stored row, read before the load
     * @return string|null null on success, else an error code
     */
    private function load($user, $pass, $before) {
        if (!is_string($before) || trim($before) === '') { return 'storage'; }
        try {
            $fresh = load_user_config_object($this->config);
            $fresh->load($user, $pass);
            if (!empty($fresh->decrypt_failed)) { return 'recover'; }
            $data = $fresh->dump();
        } catch (Throwable $e) { return 'recover'; }
        // Another session wrote while we read: we can't say which version we hold.
        if (modern_read_stored_row($this->user_config, $this->config, $user) !== $before) { return 'storage'; }
        $this->session->set('user_data', $data);
        $this->user_config->reload($data, $user);   // the live config too: a later save_user_data dumps it into the session
        $this->session->set('changed_settings', []);
        $this->session->set('modern_row_tag', modern_row_tag($before));
        return null;
    }
}

/**
 * On the sign-in request only, remember which stored version this session started from, so its first
 * save conflicts when another session saved since.
 */
class Hm_Handler_modern_save_baseline extends Hm_Handler_Module {
    public function process() {
        $uc = $this->user_config;
        if (!$this->session->loaded || !$this->session->is_active()
            || !($uc instanceof Hm_User_Config_DB || $uc instanceof Hm_User_Config_File)) { return; }
        $user = $this->session->get('username', false);
        if (!is_string($user) || $user === '') { return; }
        // Accepted limit: a save by another session between load_user_data's read and this one is adopted unseen;
        // closing that needs load() to hand back the row it read.
        $this->session->set('modern_row_tag', modern_row_tag(modern_read_stored_row($uc, $this->config, $user)));
    }
}

/**
 * The same lockout on Cypht's ?page=save, before its form handler checks the password. When locked, the posted
 * password is removed, so Cypht's form check fails and nothing is checked or saved.
 */
class Hm_Handler_modern_lock_save extends Hm_Handler_Module {
    protected $field = 'password';

    public function process() {
        $pass = $this->request->post[$this->field] ?? null;
        $user = $this->session->get('username', false);
        if (!is_string($pass) || $pass === '' || !is_string($user) || $user === '') { return; }
        $lock = new Modern_Lockout($this->config, $this->module_is_supported('brute_force'), $user, $this->request->server['REMOTE_ADDR'] ?? '');
        if ($lock->locked()) {
            unset($this->request->post[$this->field]);
            Hm_Msgs::add('Too many wrong passwords. Wait a few minutes, then try again.', 'danger');
            return;
        }
        // Without the set, leave the only password check to Cypht.
        if ($this->module_is_supported('brute_force')) { $lock->record($this->session->auth($user, $pass)); }
    }
}

/** And on ?page=change_password, where the password that is checked is the current one. */
class Hm_Handler_modern_lock_change extends Hm_Handler_modern_lock_save {
    protected $field = 'old_pass';
}

/** And on "save and sign out", which Cypht's logout handler accepts on every full page, ?page=save included. */
class Hm_Handler_modern_lock_logout extends Hm_Handler_modern_lock_save {
    public function process() {
        if (array_key_exists('save_and_logout', $this->request->post)) { parent::process(); }
    }
}

/** And on ?page=recover_settings, which checks the current password. */
class Hm_Handler_modern_lock_recover extends Hm_Handler_modern_lock_save {
    protected $field = 'new_password_recover';
}

/** Every request on Cypht's own ?page=save (GET, wrong password, good save), change_password and recover_settings: forget the version tag. Reading the row here would adopt another session's write as ours. */
class Hm_Handler_modern_save_tag extends Hm_Handler_Module {
    public function process() { modern_forget_row_tag($this->session); }
}

class Hm_Output_modern_save_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit($this->get('modern_save', modern_save_result('storage')));
    }
}

/** Read and change the new interface's settings (kept in the session, saved with your password on sign out). */
class Hm_Handler_modern_settings extends Hm_Handler_Module {
    public function process() {
        $raw = $this->request->post['modern_settings'] ?? null;
        if ($raw !== null) {
            $new = modern_parse_settings($raw);
            if ($new !== null) {
                foreach ($new as $k => $v) {
                    // Cypht's own key, so its pages and ours agree (it reads the setting as a bool).
                    $this->user_config->set($k === 'only_subscribed_folders' ? 'only_subscribed_folders_setting' : 'modern_' . $k, $v);
                }
                $this->session->set('user_data', $this->user_config->dump());
                $this->session->record_unsaved('Modern interface settings updated');
            }
        }
        $order = $this->user_config->get('modern_account_order', []);
        $senders = $this->user_config->get('modern_image_senders', []);
        $saved = $this->user_config->get('modern_saved_searches', []);
        $style = $this->user_config->get('modern_account_style', []);
        $favorites = $this->user_config->get('modern_favorites', []);
        // Output rebuilt through the same checks, so a stored value can never put anything else on the wire.
        $shortcuts = modern_parse_shortcuts($this->user_config->get('modern_shortcuts', [])) ?? [];
        $highlights = modern_parse_highlights($this->user_config->get('modern_highlights', [])) ?? [];
        $this->out('modern_settings', [
            'account_order' => is_array($order) ? array_values($order) : [],
            'favorites' => is_array($favorites) ? array_values($favorites) : [],
            'image_senders' => is_array($senders) ? array_values($senders) : [],
            'saved_searches' => is_array($saved) ? array_values($saved) : [],
            'account_style' => is_array($style) && $style ? $style : new stdClass(),
            'shortcuts' => $shortcuts ?: new stdClass(),
            'highlights' => $highlights,
            'only_subscribed_folders' => modern_setting_on($this->user_config->get('only_subscribed_folders_setting', false)),
            'unsaved' => modern_is_unsaved($this->session->get('changed_settings', [])),
        ]);
    }
}

class Hm_Output_modern_settings_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit($this->get('modern_settings', ['error' => 'unavailable']));
    }
}

/**
 * Move, copy, trash, archive or permanently delete messages.
 * Same account: IMAP MOVE/COPY (new UIDs come back for undo). Across accounts: the message is
 * appended to the other account, then removed from the first with UID EXPUNGE only, so other
 * messages marked deleted in that folder are never purged. Without UIDPLUS a cross-account move
 * is refused rather than risking that (Cypht's own code uses a plain EXPUNGE; see upstream/README.md F5).
 * Trash and Archive use each account's own folder for that role; with none, the request fails
 * for those messages and nothing is deleted.
 */
class Hm_Handler_modern_move extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $action = $post['modern_action'];
        $items = modern_parse_items($post['modern_items']);
        $dest = in_array($action, ['move', 'copy'], true) ? modern_parse_dest($post['modern_dest']) : null;
        $results = [];
        $boxes = [];
        $box = function ($sid) use (&$boxes) {
            if (!array_key_exists($sid, $boxes)) {
                $m = Hm_IMAP_List::dump($sid) ? Hm_IMAP_List::get_connected_mailbox($sid, $this->cache) : null;
                $boxes[$sid] = ($m && $m->authed() && $m->is_imap()) ? $m : null;
            }
            return $boxes[$sid];
        };
        foreach (modern_group_items($items) as $sid => $folders) {
            $src = $box($sid);
            foreach ($folders as $hex => $uids) {
                $fail = function ($why) use (&$results, $sid, $hex, $uids) {
                    foreach ($uids as $u) { $results[] = ['from' => "$sid:$hex:$u", 'ok' => false, 'error' => $why]; }
                };
                if (!$src) { $fail('account_unavailable'); continue; }
                $folder = hex2bin($hex);
                $target = $dest;
                if ($action === 'trash' || $action === 'archive') {
                    $path = $this->role_folder($src, $sid, $action);
                    if ($path === null) { $fail('no_' . $action . '_folder'); continue; }
                    if ($path === $folder) { $fail('already_there'); continue; }
                    $target = [$sid, bin2hex($path)];
                }
                if ($action === 'delete') {
                    $results = array_merge($results, $this->remove($src, $sid, $hex, $uids));
                    continue;
                }
                $verb = $action === 'copy' ? 'COPY' : 'MOVE';
                if ($target[0] === $sid) {
                    if ($target[1] === $hex) { $fail('already_there'); continue; }
                    $res = $src->message_action($folder, $verb, $uids, hex2bin($target[1]));
                    if (empty($res['status'])) { $fail('server_refused'); continue; }
                    $map = [];
                    foreach ((array) ($res['responses'] ?? []) as $r) { if (isset($r['oldUid'], $r['newUid'])) { $map[(string) $r['oldUid']] = (string) $r['newUid']; } }
                    foreach ($uids as $u) {
                        $results[] = ['from' => "$sid:$hex:$u", 'ok' => true, 'to' => isset($map[$u]) ? "{$target[0]}:{$target[1]}:{$map[$u]}" : null];
                    }
                } else {
                    $dst = $box($target[0]);
                    if (!$dst) { $fail('account_unavailable'); continue; }
                    $results = array_merge($results, $this->across($src, $dst, $sid, $hex, $uids, $target, $verb));
                }
            }
        }
        $this->out('modern_move', ['results' => $results]);
    }

    private function role_folder($mailbox, $sid, $role) {
        $user = $this->user_config->get('special_imap_folders', []);
        $map = modern_role_map((array) ($mailbox->get_special_use_mailboxes() ?: []), (array) ($user[$sid] ?? []));
        $path = array_search($role, $map, true);
        return $path === false ? null : (string) $path;
    }

    /** Permanently remove, one UID at a time, never purging other deleted messages. */
    private function remove($mailbox, $sid, $hex, $uids) {
        $out = [];
        $conn = $mailbox->get_connection();
        $uidplus = $conn && $conn->is_supported('UIDPLUS');
        foreach ($uids as $u) {
            if (!$uidplus) { $out[] = ['from' => "$sid:$hex:$u", 'ok' => false, 'error' => 'server_cannot_delete_safely']; continue; }
            $ok = !empty($mailbox->message_action(hex2bin($hex), 'DELETE', [$u])['status']) && $this->uid_expunge($mailbox, $conn, hex2bin($hex), $u);
            $out[] = ['from' => "$sid:$hex:$u", 'ok' => $ok];
        }
        return $out;
    }

    /** UID EXPUNGE one message (the folder is selected by the DELETE before it), then confirm it's gone. */
    private function uid_expunge($mailbox, $conn, $folder, $uid) {
        $conn->send_command('UID EXPUNGE ' . $uid . "\r\n");
        $conn->get_response(false, true);
        $left = $mailbox->get_message_list($folder, [$uid]);
        return !isset($left[$uid]);
    }

    private function across($src, $dst, $sid, $hex, $uids, $target, $verb) {
        $out = [];
        $folder = hex2bin($hex);
        $conn = $src->get_connection();
        if (!$conn) {
            foreach ($uids as $u) { $out[] = ['from' => "$sid:$hex:$u", 'ok' => false, 'error' => 'account_unavailable']; }
            return $out;
        }
        if ($verb === 'MOVE' && !$conn->is_supported('UIDPLUS')) {
            foreach ($uids as $u) { $out[] = ['from' => "$sid:$hex:$u", 'ok' => false, 'error' => 'server_cannot_delete_safely']; }
            return $out;
        }
        foreach ($uids as $u) {
            $from = "$sid:$hex:$u";
            $detail = $src->get_message_list($folder, [$u]);
            if (!isset($detail[$u])) { $out[] = ['from' => $from, 'ok' => false, 'error' => 'not_found']; continue; }
            // The copy must carry flags, keywords and the arrival date: read them before
            // get_message_content, which marks the source read. No FETCH line with FLAGS or no
            // date: the server refused, nothing is copied (a wrong date must never be copied).
            if (!$src->select_folder($folder)) { $out[] = ['from' => $from, 'ok' => false, 'error' => 'server_refused']; continue; }
            $conn->send_command("UID FETCH $u (FLAGS INTERNALDATE)\r\n");
            $meta = modern_append_meta(array_map(fn ($l) => is_array($l) ? implode(' ', array_map('strval', $l)) : (string) $l, $conn->get_response(false, true) ?: []));
            if ($meta['date'] === null) { $out[] = ['from' => $from, 'ok' => false, 'error' => 'server_refused']; continue; }
            $seen = $meta['seen'];
            $raw = $src->get_message_content($folder, $u);
            if (!is_string($raw) || $raw === '') { $out[] = ['from' => $from, 'ok' => false, 'error' => 'not_found']; continue; }
            if (!$seen) { $src->message_action($folder, 'UNREAD', [$u]); }   // reading the source must not mark it read
            $raw = rtrim(str_replace("\n", "\r\n", str_replace("\r\n", "\n", $raw))) . "\r\n";
            $date = modern_true_date($meta['date'], $raw);   // Repair an INTERNALDATE copied by an older release
            $dest = hex2bin($target[1]);
            $new = modern_append($dst->get_connection(), $dest, $raw, array_merge($meta['flags'], $meta['keywords']), $date);
            if (!$new && $meta['keywords']) { $new = modern_append($dst->get_connection(), $dest, $raw, $meta['flags'], $date); }   // some servers refuse new keywords
            if (!$new) { $out[] = ['from' => $from, 'ok' => false, 'error' => 'server_refused']; continue; }
            $ok = true;
            if ($verb === 'MOVE') {
                $ok = !empty($src->message_action($folder, 'DELETE', [$u])['status']) && $this->uid_expunge($src, $conn, $folder, $u);
            }
            $out[] = ['from' => $from, 'ok' => $ok, 'to' => is_numeric($new) ? "{$target[0]}:{$target[1]}:$new" : null,
                      'error' => $ok ? null : 'copied_but_not_removed'];
        }
        return $out;
    }
}

class Hm_Output_modern_move_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit($this->get('modern_move', ['error' => 'unavailable']));
    }
}

/** Sending identities for the From picker. */
class Hm_Handler_modern_identities extends Hm_Handler_Module {
    public function process() {
        $imap_for = function ($user, $server) {
            $s = Hm_IMAP_List::fetch($user, $server);
            return is_array($s) && isset($s['id']) ? (string) $s['id'] : null;
        };
        $smtp = $this->get('smtp_servers', []);
        $this->out('modern_identities', modern_identities(is_array($smtp) ? $smtp : [], (array) $this->get('compose_profiles', []), $imap_for, modern_purifier()));
        $this->out('modern_sig_format', modern_sig_mode($this->user_config) ? 'html' : 'text');
        // For the "Send through" choice: id and display name only, never host or user.
        $list = [];
        foreach (is_array($smtp) ? $smtp : [] as $srv) {
            if (is_array($srv) && modern_sid($srv['id'] ?? null)) { $list[] = ['id' => $srv['id'], 'name' => modern_str($srv['name'] ?? '', 200)]; }
        }
        $this->out('modern_smtp_list', $list);
    }
}
class Hm_Output_modern_identities_json extends Hm_Output_modern_base {
    protected function output() {
        $this->emit(['identities' => $this->get('modern_identities', []), 'signature_format' => $this->get('modern_sig_format', 'text'),
                     'smtp_servers' => $this->get('modern_smtp_list', [])]);
    }
}


/**
 * Create, edit, delete or default an identity (Cypht profile) with Cypht's own store (Hm_Profiles), the same
 * records and the same rules as its Identities page. user and server come from the IMAP account record, never
 * from the request. Nothing is saved here: Cypht keeps the change in the session and writes it on sign out.
 * Signatures stay on ajax_modern_signature; an edit never touches the stored signature.
 */
class Hm_Handler_modern_identity extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        if (!class_exists('Hm_Profiles')) { $this->fail('unavailable'); return; }
        Hm_Profiles::init($this);
        $action = $post['modern_action'];
        $imap_for = function ($user, $server) {
            $s = Hm_IMAP_List::fetch($user, $server);
            return is_array($s) && isset($s['id']) ? (string) $s['id'] : null;
        };
        $show = function ($id) use ($imap_for) {
            $p = Hm_Profiles::get($id);
            if (!is_array($p)) { return null; }
            return modern_identity_row($p + ['id' => $id], $imap_for, modern_purifier(), array_key_exists('autocreate', $p) && is_array(Hm_SMTP_List::dump($p['smtp_id'] ?? '')));
        };
        if ($action === 'create' || $action === 'edit') {
            $imap = Hm_IMAP_List::dump($post['imap_server_id']);
            $smtp = Hm_SMTP_List::dump($post['modern_smtp']);
            if (!is_array($imap) || !is_array($smtp)) { $this->fail('not_found'); return; }
            $profile = [
                'name' => $post['modern_name'], 'address' => $post['modern_address'], 'replyto' => $post['modern_replyto'],
                'smtp_id' => $post['modern_smtp'], 'server' => $imap['server'], 'user' => $imap['user'], 'type' => 'imap',
            ];
            if (isset($post['modern_remark'])) { $profile['rmk'] = $post['modern_remark']; }
            // Cypht's duplicate check, also on edit (not against itself).
            $self = $action === 'edit' ? (string) $post['modern_profile'] : null;
            foreach (Hm_Profiles::getAll() as $pid => $p) {
                if ((string) $pid === $self) { continue; }
                if (($p['smtp_id'] ?? null) === $profile['smtp_id'] && (($p['address'] ?? null) === $profile['address']
                    || ($p['replyto'] ?? null) === $profile['replyto'])) { $this->fail('duplicate'); return; }
            }
            if ($action === 'create') {
                $profile += ['sig' => '', 'rmk' => '', 'default' => false];
                $id = Hm_Profiles::add($profile);
                $this->session->record_unsaved('Identity added');
            } else {
                $id = (string) $post['modern_profile'];
                $old = Hm_Profiles::get($id);
                if (!is_array($old)) { $this->fail('not_found'); return; }
                if (array_key_exists('imap_id', $old)) { $profile['imap_id'] = $post['imap_server_id']; }
                Hm_Profiles::edit($id, $profile);   // array_merge: sig, default and the rest stay as they were
                $this->session->record_unsaved('Identity updated');
            }
            $this->out('modern_identity', ['ok' => true, 'profile_id' => $id, 'identity' => $show($id)]);
            return;
        }
        $id = (string) $post['modern_profile'];
        $p = Hm_Profiles::get($id);
        if (!is_array($p)) { $this->fail('not_found'); return; }
        if ($action === 'delete') {
            if (array_key_exists('autocreate', $p) && is_array(Hm_SMTP_List::dump($p['smtp_id'] ?? ''))) { $this->fail('locked'); return; }
            Hm_Profiles::del($id);
            $this->session->record_unsaved('Identity deleted');
            $this->out('modern_identity', ['ok' => true, 'profile_id' => $id, 'identity' => null]);
            return;
        }
        Hm_Profiles::setDefault($id);
        $this->session->record_unsaved('Default identity changed');
        $this->out('modern_identity', ['ok' => true, 'profile_id' => $id, 'identity' => $show($id)]);
    }
    private function fail($code) { $this->out('modern_identity', ['ok' => false, 'error' => $code]); }
}
class Hm_Output_modern_identity_json extends Hm_Output_modern_base {
    protected function output() {
        $d = $this->get('modern_identity', []);
        $out = ['ok' => ($d['ok'] ?? false) === true];
        if (!$out['ok']) { $out['error'] = in_array($d['error'] ?? '', ['duplicate', 'locked', 'not_found'], true) ? $d['error'] : 'unavailable'; }
        else { $out['profile_id'] = modern_sid($d['profile_id'] ?? null); $out['identity'] = is_array($d['identity'] ?? null) ? $d['identity'] : null; }
        $this->emit($out);
    }
}

/**
 * Edit one identity's signature. Stored in the profile's own 'sig' field in the format
 * classic Cypht uses for the current compose setting, so Cypht's Sign button and identities page read it
 * as if it had been typed there. Refused if the client edited it for a different format than the
 * current setting (the setting changed in another tab).
 */
class Hm_Handler_modern_signature extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        if (!class_exists('Hm_Profiles')) { $this->out('modern_signature', ['error' => 'unavailable']); return; }
        Hm_Profiles::init($this);
        $id = (string) $post['modern_profile'];
        $profile = Hm_Profiles::get($id);
        if (!is_array($profile)) { $this->out('modern_signature', ['error' => 'not_found']); return; }
        $html_mode = modern_sig_mode($this->user_config);
        if (($post['modern_format'] === 'html') !== $html_mode) { $this->out('modern_signature', ['error' => 'format_changed']); return; }
        $purify = modern_purifier();
        if ($html_mode && !$purify) { $this->out('modern_signature', ['error' => 'unavailable']); return; }
        $sig = modern_sig_for_storage($post['modern_sig'], $html_mode, $purify);
        if ($sig === null) { $this->out('modern_signature', ['error' => 'too_long']); return; }
        if ($sig !== (string) ($profile['sig'] ?? '')) {
            Hm_Profiles::edit($id, ['sig' => $sig]);
            $this->session->record_unsaved('Signature updated');
        }
        $this->out('modern_signature', ['ok' => true, 'profile_id' => $id] + modern_sig_views($sig, $purify));
    }
}
class Hm_Output_modern_signature_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_signature', ['error' => 'unavailable'])); }
}

/** Body format for Cypht's MIME builder: 0 plain text, 2 Markdown (Cypht converts it with raw HTML stripped). */
class Hm_Handler_modern_compose_type extends Hm_Handler_Module {
    public function process() {
        // Cypht's sent-copy and reply handlers may ask the classic page to redirect; this API answers in
        // JSON instead. A protected empty value can't be overwritten later in the request.
        $this->out('redirect_url', '', true);
        $this->out('smtp_compose_type', ($this->request->post['modern_format'] ?? '') === 'markdown' ? 2 : 0);
    }
}

/** Result of Cypht's own send pipeline, with its messages as plain text. */
class Hm_Handler_modern_send_result extends Hm_Handler_Module {
    public function process() {
        // Once sent, the uploaded copies are no longer needed: remove them from the server.
        if ($this->get('msg_sent') && !empty($this->request->post['send_uploaded_files'])) {
            $dir = $this->config->get('attachment_dir');
            $userpath = md5($this->session->get('username', false));
            foreach ((array) json_decode($this->request->post['send_uploaded_files'], true) as $n) {
                $path = is_string($n) ? user_attachment_path($dir, $userpath, $n) : false;
                if ($path !== false && is_file($path)) { @unlink($path); }
            }
        }
        $msgs = [];
        foreach ((array) Hm_Msgs::get() as $m) {
            $text = is_array($m) ? ($m['text'] ?? '') : (string) $m;
            $type = is_array($m) ? ($m['type'] ?? 'info') : 'info';
            if ($text !== '') { $msgs[] = ['type' => modern_str($type, 20), 'text' => modern_str(strip_tags((string) $text), 500)]; }
        }
        $this->out('modern_send', ['sent' => (bool) $this->get('msg_sent'), 'messages' => $msgs,
            'sent_uid' => is_scalar($this->get('sent_msg_uid')) && $this->get('sent_msg_uid') !== true ? (string) $this->get('sent_msg_uid') : null,
            'draft_id' => is_numeric($this->get('draft_id')) ? (int) $this->get('draft_id') : null]);
    }
}
class Hm_Output_modern_send_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_send', ['error' => 'unavailable'])); }
}

/**
 * Attachments for compose: one file per request into Cypht's per-user attachment folder, where
 * Cypht's send and draft code picks them up by name. Or remove one by name.
 */
class Hm_Handler_modern_attach extends Hm_Handler_Module {
    const MAX = 26214400; // 25 MB per file

    public function process() {
        $dir = $this->config->get('attachment_dir');
        $user_dir = user_attachment_dir($dir, $this->session->get('username', false));
        if (!$user_dir) { $this->out('modern_attach', ['ok' => false, 'error' => 'not_configured']); return; }
        if (!is_dir($user_dir)) { @mkdir($user_dir, 0700, true); }
        $userpath = md5($this->session->get('username', false));
        if (isset($this->request->post['modern_remove'])) {
            $path = user_attachment_path($dir, $userpath, $this->request->post['modern_remove']);
            $ok = $path !== false && is_file($path) && @unlink($path);
            $this->out('modern_attach', ['ok' => $ok]);
            return;
        }
        $f = $this->request->files['modern_file'] ?? null;
        if (!is_array($f) || ($f['error'] ?? 1) !== 0 || !is_uploaded_file($f['tmp_name'] ?? '')) {
            $this->out('modern_attach', ['ok' => false, 'error' => 'no_file']); return;
        }
        if ((int) $f['size'] > self::MAX) { $this->out('modern_attach', ['ok' => false, 'error' => 'too_large']); return; }
        $data = @file_get_contents($f['tmp_name']);
        $final = $data === false ? false : modern_store_upload($dir, $userpath, $this->session, $f['name'] ?? '', $data);
        @unlink($f['tmp_name']);
        if ($final === false) { $this->out('modern_attach', ['ok' => false, 'error' => 'not_saved']); return; }
        $this->out('modern_attach', ['ok' => true, 'name' => $final, 'size' => (int) $f['size']]);
    }
}
class Hm_Output_modern_attach_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_attach', ['error' => 'unavailable'])); }
}

/**
 * Drafts and sent copies need Cypht's special-folder mapping. When an account has none for a role
 * but the server marks a folder for it (SPECIAL-USE), use that folder, like the server intends.
 * Kept in the session and saved with the other settings on sign out.
 */
class Hm_Handler_modern_special_defaults extends Hm_Handler_Module {
    public function process() {
        $sid = $this->request->post['draft_smtp'] ?? $this->request->post['compose_smtp_id'] ?? null;
        $profile = is_string($sid) ? profile_from_compose_smtp_id((array) $this->get('compose_profiles', []), $sid) : null;
        if (!$profile || ($profile['type'] ?? '') !== 'imap') { return; }
        $imap = Hm_IMAP_List::fetch($profile['user'] ?? '', $profile['server'] ?? '');
        if (!is_array($imap) || !isset($imap['id'])) { return; }
        $id = $imap['id'];
        $specials = $this->user_config->get('special_imap_folders', []);
        $entry = is_array($specials[$id] ?? null) ? $specials[$id] : [];
        if (!empty($entry['draft']) && !empty($entry['sent'])) { return; }
        $mailbox = Hm_IMAP_List::get_connected_mailbox($id, $this->cache);
        if (!$mailbox || !$mailbox->authed()) { return; }
        $server = (array) ($mailbox->get_special_use_mailboxes() ?: []);
        $changed = false;
        foreach (['draft' => 'drafts', 'sent' => 'sent'] as $cypht => $su) {
            if (empty($entry[$cypht]) && !empty($server[$su]) && is_string($server[$su])) { $entry[$cypht] = $server[$su]; $changed = true; }
        }
        if (!$changed) { return; }
        $specials[$id] = $entry;
        $this->user_config->set('special_imap_folders', $specials);
        $this->session->set('user_data', $this->user_config->dump());
        $this->session->record_unsaved('Special folders taken from the server');
    }
}

/**
 * Search. Scope "inboxes": each account's Inbox; "everywhere": every selectable folder except
 * Trash and Junk, at most 60 folders; "folder": exactly the folder the person picked in one
 * account, so Trash and Junk are searched there too. Newest 200 matches, merged by date.
 */
class Hm_Handler_modern_search extends Hm_Handler_Module {
    const MAX_RESULTS = 200, MAX_FOLDERS = 60;

    public function process() {
        list($targets, $terms) = modern_parse_search($this->request->post['modern_query']);
        $scope = $this->request->post['modern_scope'] ?? 'inboxes';
        $rows = []; $unavailable = []; $searched = 0;
        if ($scope === 'folder' && !Hm_IMAP_List::dump($this->request->post['imap_server_id'])) {
            $this->out('modern_search', ['messages' => [], 'unavailable' => [], 'truncated' => false]);   // like the list handler
            return;
        }
        foreach (($scope === 'folder' ? [$this->request->post['imap_server_id']] : array_keys(Hm_IMAP_List::dump() ?: [])) as $id) {
            $mailbox = Hm_IMAP_List::get_connected_mailbox($id, $this->cache);
            if (!$mailbox || !$mailbox->authed() || !$mailbox->is_imap()) { $unavailable[] = (string) $id; continue; }
            $mailbox->set_search_charset('UTF-8');
            $folders = $scope === 'folder' ? [hex2bin($this->request->post['folder'])] : ['INBOX'];
            if ($scope === 'everywhere') {
                $user = $this->user_config->get('special_imap_folders', []);
                $roles = modern_role_map((array) ($mailbox->get_special_use_mailboxes() ?: []), (array) ($user[$id] ?? []));
                $folders = [];
                foreach ((array) $mailbox->get_folders() as $path => $f) {
                    if (!empty($f['noselect']) || in_array($roles[$path] ?? '', ['trash', 'junk'], true)) { continue; }
                    $folders[] = (string) $path;
                }
            }
            foreach ($folders as $folder) {
                if (++$searched > self::MAX_FOLDERS) { break 2; }
                $uids = $mailbox->search($folder, $targets, $terms);
                if (!$uids) { continue; }
                rsort($uids, SORT_NUMERIC);
                $uids = array_slice($uids, 0, self::MAX_RESULTS);
                list($previews, $tags, $flags) = modern_fetch_extras($mailbox, $folder, $uids);
                foreach ((array) $mailbox->get_message_list($folder, $uids) as $msg) {
                    $msg['server_id'] = $id;
                    $msg['folder'] = bin2hex($folder);
                    $msg['preview_msg'] = $previews[(string) ($msg['uid'] ?? '')] ?? '';
                    $msg['flags'] = $flags[(string) ($msg['uid'] ?? '')] ?? ($msg['flags'] ?? '');   // Cypht's own string joins flags and keywords
                    $row = modern_normalize_list_message($msg);
                    $row['tags'] = $tags[(string) ($msg['uid'] ?? '')] ?? [];
                    $rows[] = $row;
                }
            }
        }
        $rows = array_slice(modern_sort_messages($rows), 0, self::MAX_RESULTS);
        $this->out('modern_search', ['messages' => $rows, 'unavailable' => $unavailable, 'truncated' => $searched > self::MAX_FOLDERS]);
    }
}
class Hm_Output_modern_search_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_search', ['error' => 'unavailable'])); }
}

/** Add or remove a tag (IMAP keyword) on messages; shared with other mail apps that use keywords. */
class Hm_Handler_modern_tag extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $tag = $post['modern_tag'];
        $sign = $post['modern_action'] === 'add' ? '+' : '-';
        $results = [];
        foreach (modern_group_items(modern_parse_items($post['modern_items'])) as $sid => $folders) {
            $mailbox = Hm_IMAP_List::dump($sid) ? Hm_IMAP_List::get_connected_mailbox($sid, $this->cache) : null;
            foreach ($folders as $hex => $uids) {
                $ok = false;
                if ($mailbox && $mailbox->authed() && $mailbox->is_imap() && $mailbox->select_folder(hex2bin($hex))) {
                    $conn = $mailbox->get_connection();
                    $conn->send_command('UID STORE ' . implode(',', $uids) . " {$sign}FLAGS ($tag)\r\n");
                    $res = implode(' ', array_map(fn ($l) => is_array($l) ? implode(' ', $l) : (string) $l, $conn->get_response(false, true) ?: []));
                    $ok = stripos($res, ' OK') !== false && stripos($res, ' NO ') === false && stripos($res, ' BAD ') === false;
                }
                foreach ($uids as $u) { $results[] = ['from' => "$sid:$hex:$u", 'ok' => $ok]; }
            }
        }
        $this->out('modern_tag', ['results' => $results]);
    }
}
class Hm_Output_modern_tag_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_tag', ['error' => 'unavailable'])); }
}

/**
 * Folders and subscriptions. The folder list for the Folders screen: one LIST "*" (and one LSUB for the
 * subscribed state), as an allow-list. Read only.
 */
class Hm_Handler_modern_folders extends Hm_Handler_Module {
    public function process() {
        $sid = $this->request->post['imap_server_id'];
        $mailbox = Hm_IMAP_List::dump($sid) ? Hm_IMAP_List::get_connected_mailbox($sid, $this->cache) : null;
        if (!$mailbox || !$mailbox->authed() || !$mailbox->is_imap()) { $this->out('modern_folders', ['ok' => false, 'error' => 'account_unavailable']); return; }
        $list = (array) ($mailbox->get_folders(false) ?: []);
        $subscribed = modern_subscribed_set($mailbox);
        $user = $this->user_config->get('special_imap_folders', []);
        $roles = modern_role_map((array) ($mailbox->get_special_use_mailboxes() ?: []), (array) ($user[$sid] ?? []));
        $linked = modern_sieve_linked($this, $sid);
        $sieve = [];
        foreach ((array) $linked as $path) { if (is_string($path)) { $sieve[$path] = true; } }
        $this->out('modern_folders', ['ok' => true, 'folders' => modern_folder_rows($list, $subscribed, $roles, $sieve)]);
    }
}
class Hm_Output_modern_folders_json extends Hm_Output_modern_base {
    protected function output() {
        $d = $this->get('modern_folders', []);
        if (($d['ok'] ?? false) !== true) { $this->emit(['ok' => false, 'error' => modern_folder_error($d['error'] ?? null)]); return; }
        $this->emit(['ok' => true, 'folders' => is_array($d['folders'] ?? null) ? $d['folders'] : []]);
    }
}

/**
 * Create, rename (or move under another parent), delete, give a role to, and subscribe folders.
 * Names are built with the server's own delimiter (Cypht's rename assumes "."; upstream F7). INBOX can't be
 * renamed or deleted. Roles are written straight into special_imap_folders (Cypht's own handlers ignore Junk
 * when clearing, and rename/delete leave the roles pointing at a folder that is gone); saved on sign out.
 */
class Hm_Handler_modern_folder extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $sid = $post['imap_server_id'];
        $mailbox = Hm_IMAP_List::dump($sid) ? Hm_IMAP_List::get_connected_mailbox($sid, $this->cache) : null;
        if (!$mailbox || !$mailbox->authed() || !$mailbox->is_imap()) { $this->out('modern_folder', ['ok' => false, 'error' => 'account_unavailable']); return; }
        $conn = $mailbox->get_connection();
        $ns = get_personal_ns($conn);
        $delim = (string) ($ns['delim'] ?? '');
        $parent = isset($post['modern_parent']) && $post['modern_parent'] !== '' ? hex2bin($post['modern_parent']) : null;
        $folder = isset($post['folder']) ? hex2bin($post['folder']) : null;
        $full = function ($name) use (&$parent, $delim, $ns) {
            $n = $parent !== null ? $parent . $delim . $name : $name;
            if (!empty($ns['prefix']) && strpos($n, $ns['prefix']) !== 0) { $n = $ns['prefix'] . $n; }
            return $n;
        };
        $out = ['ok' => false];
        switch ($post['modern_action']) {
            case 'create':
                if (!modern_folder_name_ok($post['modern_name'], $delim) || ($parent !== null && $delim === '')) { $out['error'] = 'bad_name'; break; }
                $new = $full($post['modern_name']);
                if ($this->folder_exists($mailbox, $new, false)) { $out['error'] = 'exists'; break; }
                $out = ['ok' => (bool) $conn->create_mailbox($new), 'folder' => bin2hex($new)];
                if ($out['ok']) { $mailbox->folder_subscription($new, true); }
                break;
            case 'rename':
                if (strcasecmp($folder, 'INBOX') === 0) { $out['error'] = 'inbox'; break; }
                if (!modern_folder_name_ok($post['modern_name'], $delim)) { $out['error'] = 'bad_name'; break; }
                if ($parent === null && $delim !== '' && ($p = strrpos($folder, $delim)) !== false && ($post['modern_parent'] ?? null) === null) {   // absent (Cypht's filter makes it null) = stay; "" = top level
                    $parent = substr($folder, 0, $p);   // a plain rename keeps the folder where it is
                }
                if ($parent !== null && ($parent === $folder || ($delim !== '' && strpos($parent . $delim, $folder . $delim) === 0))) { $out['error'] = 'into_itself'; break; }
                $new = $full($post['modern_name']);
                if ($this->folder_exists($mailbox, $new, false)) { $out['error'] = 'exists'; break; }
                $out = ['ok' => (bool) $conn->rename_mailbox($folder, $new), 'folder' => bin2hex($new)];
                if ($out['ok']) {
                    $mailbox->folder_subscription($new, true);
                    $this->change_specials($sid, fn ($e) => modern_special_move($e, $folder, $new, $delim));
                }
                break;
            case 'delete':
                if (strcasecmp($folder, 'INBOX') === 0) { $out['error'] = 'inbox'; break; }
                // Cypht refuses to delete a folder a Sieve filter uses. A folder below it counts too, because the delete is recursive.
                $blocked = modern_delete_blocked(modern_sieve_linked($this, $sid), $folder, $delim);
                if ($blocked !== null) { $out['error'] = $blocked; break; }
                $out = ['ok' => (bool) $conn->delete_mailbox($folder)];
                if ($out['ok']) { $this->change_specials($sid, fn ($e) => modern_special_move($e, $folder, null, $delim)); }
                break;
            case 'special':
                if (!$this->folder_exists($mailbox, $folder, true)) { $out['error'] = 'not_found'; break; }
                $role = $post['modern_role'];
                $this->change_specials($sid, function ($e) use ($role, $folder) { $e[$role] = $folder; return $e; });
                $out = ['ok' => true, 'folder' => bin2hex($folder)];
                break;
            case 'unspecial':
                $role = $post['modern_role'];
                $this->change_specials($sid, function ($e) use ($role) { $e[$role] = ''; return $e; });
                $out = ['ok' => true];
                break;
            case 'detect':
                $found = (array) ($mailbox->get_special_use_mailboxes() ?: []);
                $this->change_specials($sid, function ($e) use ($found) {
                    foreach (['sent' => 'sent', 'draft' => 'drafts', 'trash' => 'trash', 'archive' => 'archive', 'junk' => 'junk'] as $role => $flag) {
                        if (isset($found[$flag]) && is_string($found[$flag]) && $found[$flag] !== '') { $e[$role] = mb_convert_encoding($found[$flag], 'UTF-8', 'UTF7-IMAP'); }
                    }
                    return $e;
                });
                $out = ['ok' => true];
                break;
            case 'subscribe':
            case 'unsubscribe':
                if (!modern_mailbox_name_ok($folder) || !$this->folder_exists($mailbox, $folder, false)) { $out['error'] = 'not_found'; break; }
                $out = ['ok' => (bool) $mailbox->folder_subscription($folder, $post['modern_action'] === 'subscribe'), 'folder' => bin2hex($folder)];
                break;
        }
        if (!empty($out['ok'])) {
            $this->cache->del('imap_folders_imap_' . $sid . '_');   // Cypht's folder-list cache
            if (in_array($post['modern_action'], ['special', 'unspecial', 'detect', 'rename', 'delete'], true)) {
                $out['special'] = $this->role_paths($mailbox, $sid);
            }
        }
        $this->out('modern_folder', $out);
    }

    private function folder_exists($mailbox, $folder, $selectable) {
        $list = (array) ($mailbox->get_folders(false) ?: []);
        return isset($list[$folder]) && (!$selectable || empty($list[$folder]['noselect']));
    }

    /** role name (as the list uses it) => hex path, server flags and your choices together. */
    private function role_paths($mailbox, $sid) {
        $user = $this->user_config->get('special_imap_folders', []);
        $map = modern_role_map((array) ($mailbox->get_special_use_mailboxes() ?: []), (array) ($user[$sid] ?? []));
        $out = [];
        foreach ($map as $path => $role) { if (in_array($role, ['sent', 'drafts', 'trash', 'archive', 'junk'], true)) { $out[$role] = bin2hex((string) $path); } }
        return $out ?: new stdClass();
    }

    /** Apply $fn to the account's role entry and keep the result in the session (saved on sign out). */
    private function change_specials($sid, callable $fn) {
        $all = $this->user_config->get('special_imap_folders', []);
        $next = modern_special_apply(is_array($all) ? $all : [], $sid, $fn);
        if ($next === null) { return; }
        $this->user_config->set('special_imap_folders', $next);
        $this->session->set('user_data', $this->user_config->dump());
        $this->session->record_unsaved('Special folders updated');
    }
}
class Hm_Output_modern_folder_json extends Hm_Output_modern_base {
    protected function output() {
        $d = $this->get('modern_folder', []);
        $out = ['ok' => ($d['ok'] ?? false) === true];
        if (!$out['ok']) { $out['error'] = modern_folder_error($d['error'] ?? null); }
        if (isset($d['folder']) && is_string($d['folder']) && preg_match('/^(?:[0-9a-f]{2}){1,1000}$/', $d['folder']) === 1) { $out['folder'] = $d['folder']; }
        if ($out['ok'] && isset($d['special'])) {
            $sp = [];
            foreach ((array) $d['special'] as $role => $hex) {
                if (in_array($role, ['sent', 'drafts', 'trash', 'archive', 'junk'], true) && is_string($hex) && preg_match('/^(?:[0-9a-f]{2}){1,1000}$/', $hex) === 1) { $sp[$role] = $hex; }
            }
            $out['special'] = $sp ?: new stdClass();
        }
        $this->emit($out);
    }
}

/** Stylesheet that gives Cypht's own pages the new interface's type, colours and controls. */
class Hm_Output_modern_classic_css extends Hm_Output_Module {
    protected function output() {
        $v = defined('CACHE_ID') ? CACHE_ID : MODERN_VERSION;
        return '<link href="' . WEB_ROOT . 'modules/api_json/assets/classic.css?v=' . $this->html_safe($v) . '" media="all" rel="stylesheet" type="text/css" />';
    }
}

/** Small fixes on Cypht's own pages that CSS cannot make (date format, labels, empty states). */
class Hm_Output_modern_classic_js extends Hm_Output_Module {
    protected function output() {
        $v = defined('CACHE_ID') ? CACHE_ID : MODERN_VERSION;
        return '<script src="' . WEB_ROOT . 'modules/api_json/assets/classic.js?v=' . $this->html_safe($v) . '" defer></script>';
    }
}

/**
 * A signed-in visit to the bare address opens the new interface when the operator selects it.
 * Runs before load_user_data: the first redirect_url wins, so the user's start page cannot take over.
 * A fresh sign-in needs nothing here, Cypht's login handler already claims redirect_url.
 */
class Hm_Handler_modern_land extends Hm_Handler_Module {
    public function process() {
        if (modern_lands_new($this->config->get('redirect_after_login'), $this->request->method,
            $this->request->type, $this->request->server['REQUEST_URI'] ?? null)) {
            $this->out('redirect_url', '?page=modern');
        }
    }
}

/**
 * After a good "Save" on ?page=save, go back to where the user was. Anything else (wrong password, storage
 * failure, save and logout) keeps Cypht's reload. Cypht's "Settings saved" travels in its own cookie.
 */
class Hm_Handler_modern_save_return extends Hm_Handler_Module {
    public function process() {
        // Cypht adds exactly this notice for a good save without logout, and for nothing else.
        if (in_array('Settings saved', Hm_Msgs::get(), true)) {
            $this->out('redirect_url', modern_return_target($this->request->post['modern_return'] ?? null));
        }
    }
}

/** Link to the new interface on Cypht's own pages, so it is always one click away. */
class Hm_Output_modern_return_link extends Hm_Output_Module {
    protected function output() {
        if ($this->get('router_page_name') === 'modern') { return ''; }
        // data-external: a full page load. Without it Cypht's navigation fetches the app into its own page and fails.
        return '<a class="modern-return" data-external="1" href="?page=modern">' . $this->trans('Open new interface') . '</a>';
    }
}

/**
 * Connection test for one account (settings screen): signs in to its IMAP server and to the SMTP
 * server its identities use, with the saved settings. Returns timings and host details only.
 */
class Hm_Handler_modern_test extends Hm_Handler_Module {
    public function process() {
        $id = (string) $this->request->post['imap_server_id'];
        $details = Hm_IMAP_List::dump($id, true);
        if (!$details) { $this->out('modern_test', ['error' => 'not_found']); return; }
        $t = microtime(true);
        $mailbox = Hm_IMAP_List::connect($id, Hm_IMAP_List::get_cache($this->cache, $id));
        $ok = $mailbox && $mailbox->authed();
        $imap = ['server' => modern_server_info($details), 'ok' => (bool) $ok, 'ms' => (int) round((microtime(true) - $t) * 1000),
                 'error' => $ok ? null : ($mailbox ? 'auth' : 'connect')];
        $smtp = null;
        $imap_for = function ($user, $server) {
            $s = Hm_IMAP_List::fetch($user, $server);
            return is_array($s) && isset($s['id']) ? (string) $s['id'] : null;
        };
        $smtp_servers = $this->get('smtp_servers', []);
        foreach (modern_identities(is_array($smtp_servers) ? $smtp_servers : [], (array) $this->get('compose_profiles', []), $imap_for) as $ident) {
            if ($ident['account'] !== $id) { continue; }
            $smtp_id = explode('.', $ident['id'])[0];
            $sd = Hm_SMTP_List::dump($smtp_id, true);
            if (!$sd) { break; }
            $t = microtime(true);
            $conn = Hm_SMTP_List::connect($smtp_id, false, $sd['user'] ?? '', $sd['pass'] ?? '');
            $sok = $conn && $conn->authed();
            $smtp = ['server' => modern_server_info($sd), 'ok' => (bool) $sok, 'ms' => (int) round((microtime(true) - $t) * 1000),
                     'error' => $sok ? null : ($conn && $conn->state() === 'connected' ? 'auth' : 'connect')];
            break;
        }
        $this->out('modern_test', ['account' => $id, 'imap' => $imap, 'smtp' => $smtp]);
    }
}
class Hm_Output_modern_test_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_test', ['error' => 'unavailable'])); }
}


/**
 * Store a file for the composer the way Cypht stores uploads: in the user's attachment folder, encrypted
 * with the session key (Cypht decrypts it when sending), name made safe and unique.
 * Returns the stored name, or false.
 */
function modern_store_upload($dir, $userpath, $session, $raw_name, $data) {
    $name = modern_attachment_name($raw_name);
    if ($name === '') { $name = 'attachment'; }
    $base = pathinfo($name, PATHINFO_FILENAME); $ext = pathinfo($name, PATHINFO_EXTENSION);
    $final = $name;
    for ($i = 2; ($p = user_attachment_path($dir, $userpath, $final)) !== false && file_exists($p) && $i < 1000; $i++) {
        $final = $base . " ($i)" . ($ext !== '' ? ".$ext" : '');
    }
    $path = user_attachment_path($dir, $userpath, $final);
    if ($path === false || @file_put_contents($path, Hm_Crypt::ciphertext($data, Hm_Request_Key::generate()), LOCK_EX) === false) { return false; }
    @chmod($path, 0600);
    remember_uploaded_file_size($session, $final, strlen($data));
    return $final;
}

/** One part of a message: [mailbox, folder, struct, name] or an error string. Read-only. */
function modern_find_part($handler, $post, $part) {
    $mailbox = Hm_IMAP_List::get_connected_mailbox((string) $post['imap_server_id'], $handler->cache);
    if (!$mailbox || !$mailbox->authed()) { return 'unavailable'; }
    $folder = hex2bin($post['folder']);
    if (!$mailbox->select_folder($folder)) { return 'not_found'; }
    $conn = $mailbox->get_connection();
    $struct = $conn->get_message_structure((int) $post['imap_msg_uid']);
    $found = is_array($struct) ? $conn->search_bodystructure($struct, ['imap_part_number' => $part]) : [];
    if (!$found) { return 'not_found'; }
    $ps = array_shift($found);
    if (!is_array($ps) || mb_strtolower((string) ($ps['type'] ?? '')) === 'multipart') { return 'not_found'; }
    return [$mailbox, $folder, $ps, modern_part_name($ps)];
}

/**
 * Download or preview one attachment. Download: always application/octet-stream with an attachment
 * disposition and nosniff, so nothing in it can render in Cypht's origin. Preview: raster images only,
 * checked by their bytes, returned as a data: URL (≤ 10 MB).
 */
class Hm_Handler_modern_part extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $r = modern_find_part($this, $post, $post['modern_part']);
        if (!is_array($r)) { $this->out('modern_part', ['error' => $r]); return; }
        list($mailbox, $folder, $ps, $name) = $r;
        if (($post['modern_mode'] ?? '') === 'preview') {
            if ((int) ($ps['size'] ?? 0) > 14000000) { $this->out('modern_part', ['error' => 'too_large']); return; }
            $data = $mailbox->get_message_content($folder, (int) $post['imap_msg_uid'], $post['modern_part']);
            $type = is_string($data) && strlen($data) <= 10485760 ? modern_image_sniff($data) : null;
            if (!$type) { $this->out('modern_part', ['error' => 'not_previewable']); return; }
            $this->out('modern_part', ['name' => $name, 'data' => 'data:' . $type . ';base64,' . base64_encode($data)]);
            return;
        }
        $ascii = preg_replace('/[^A-Za-z0-9._ ()-]/', '_', $name);
        // IMAP numbers parts without the "0." prefix Cypht's structure keys use (BODY[2], not BODY[0.2]).
        $imap_part = preg_replace('/^0\./', '', $post['modern_part']);
        $mailbox->stream_message_part($folder, (int) $post['imap_msg_uid'], $imap_part, function () use ($ascii, $name) {
            while (ob_get_level()) { ob_end_clean(); }
            header('Content-Type: application/octet-stream');
            header('X-Content-Type-Options: nosniff');
            header('Cache-Control: no-store');
            header('Content-Disposition: attachment; filename="' . $ascii . '"; filename*=UTF-8\'\'' . rawurlencode($name));
        });
        if (headers_sent()) { Hm_Functions::cease(); }
        $this->out('modern_part', ['error' => 'not_found']);
    }
}
class Hm_Output_modern_part_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_part', ['error' => 'unavailable'])); }
}

/**
 * Copy attachments of a message into the composer's uploads (forwarding with attachments, reopening a
 * draft). Each part ≤ 25 MB; stored exactly like a file you upload.
 */
class Hm_Handler_modern_reattach extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $dir = $this->config->get('attachment_dir');
        $user_dir = user_attachment_dir($dir, $this->session->get('username', false));
        if (!$user_dir) { $this->out('modern_reattach', ['error' => 'not_configured']); return; }
        if (!is_dir($user_dir)) { @mkdir($user_dir, 0700, true); }
        $userpath = md5($this->session->get('username', false));
        $out = [];
        foreach (explode(',', $post['modern_parts']) as $part) {
            $r = modern_find_part($this, $post, $part);
            if (!is_array($r)) { $out[] = ['part' => $part, 'ok' => false, 'error' => $r]; continue; }
            list($mailbox, $folder, $ps, $name) = $r;
            if ((int) ($ps['size'] ?? 0) > 35000000) { $out[] = ['part' => $part, 'ok' => false, 'error' => 'too_large']; continue; }
            $data = $mailbox->get_message_content($folder, (int) $post['imap_msg_uid'], $part);
            if (!is_string($data) || strlen($data) > Hm_Handler_modern_attach::MAX) { $out[] = ['part' => $part, 'ok' => false, 'error' => 'too_large']; continue; }
            $final = modern_store_upload($dir, $userpath, $this->session, $name, $data);
            $out[] = $final === false ? ['part' => $part, 'ok' => false, 'error' => 'not_saved'] : ['part' => $part, 'ok' => true, 'name' => $final, 'size' => strlen($data)];
        }
        $this->out('modern_reattach', ['files' => $out]);
    }
}
class Hm_Output_modern_reattach_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_reattach', ['error' => 'unavailable'])); }
}


/**
 * Your replies to a conversation, from each account's Sent folder (threading): messages whose
 * In-Reply-To or References name one of the given Message-IDs. Read-only; at most 50 results.
 */
class Hm_Handler_modern_related extends Hm_Handler_Module {
    public function process() {
        $ids = modern_parse_message_ids($this->request->post['modern_ids']);
        $rows = []; $seen = [];
        foreach (array_keys(Hm_IMAP_List::dump() ?: []) as $id) {
            $mailbox = Hm_IMAP_List::get_connected_mailbox($id, $this->cache);
            if (!$mailbox || !$mailbox->authed() || !$mailbox->is_imap()) { continue; }
            $user = $this->user_config->get('special_imap_folders', []);
            $roles = modern_role_map((array) ($mailbox->get_special_use_mailboxes() ?: []), (array) ($user[$id] ?? []));
            $sent = array_search('sent', $roles, true);
            if ($sent === false) { continue; }
            $uids = [];
            foreach ($ids as $mid) {
                foreach (['HEADER In-Reply-To', 'HEADER References'] as $h) {
                    $uids = array_merge($uids, (array) ($mailbox->search((string) $sent, 'ALL', [[$h, $mid]]) ?: []));
                }
            }
            $uids = array_slice(array_values(array_unique(array_map('intval', $uids))), 0, 50);
            if (!$uids) { continue; }
            list($previews, $tags, $flags) = modern_fetch_extras($mailbox, (string) $sent, $uids);
            foreach ((array) $mailbox->get_message_list((string) $sent, $uids) as $msg) {
                $msg['server_id'] = $id;
                $msg['folder'] = bin2hex((string) $sent);
                $msg['preview_msg'] = $previews[(string) ($msg['uid'] ?? '')] ?? '';
                $msg['flags'] = $flags[(string) ($msg['uid'] ?? '')] ?? ($msg['flags'] ?? '');   // Cypht's own string joins flags and keywords
                $row = modern_normalize_list_message($msg);
                $row['tags'] = $tags[(string) ($msg['uid'] ?? '')] ?? [];
                if (isset($seen[$row['id']])) { continue; }
                $seen[$row['id']] = true;
                $rows[] = $row;
            }
        }
        $this->out('modern_related', ['messages' => array_slice(modern_sort_messages($rows), 0, 50)]);
    }
}
class Hm_Output_modern_related_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_related', ['error' => 'unavailable'])); }
}


/** Contact suggestions (same search as Cypht's own autocomplete), as plain name and address. */
class Hm_Handler_modern_contacts extends Hm_Handler_Module {
    public function process() {
        $store = $this->get('contact_store');
        $q = trim($this->request->post['modern_query']);
        $found = [];
        if (is_object($store) && method_exists($store, 'search')) {
            $store->sort('email_address');
            $found = $store->search(['display_name' => $q, 'email_address' => $q, 'nickname' => $q, 'company' => $q]);
        }
        $this->out('modern_contacts', ['contacts' => modern_contact_rows($found)]);
    }
}
class Hm_Output_modern_contacts_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_contacts', ['error' => 'unavailable'])); }
}


/**
 * Snooze: the message moves to a "Snoozed" folder in its own account, carrying its wake time as an
 * IMAP keyword ($Snoozed-YYYYMMDDHHMM, UTC). "wake" moves every due message back to its account's Inbox,
 * unread. Cypht can't run this on a schedule without your password (accounts are stored encrypted with it),
 * so the new interface wakes mail when it's open and every few minutes while it stays open.
 * Same-account MOVE only: nothing is deleted or expunged.
 */
class Hm_Handler_modern_snooze extends Hm_Handler_Module {
    const FOLDER = 'Snoozed';

    private function snooze_folder($mailbox, $create, $sid) {
        $conn = $mailbox->get_connection();
        $ns = get_personal_ns($conn);
        $name = (!empty($ns['prefix']) ? $ns['prefix'] : '') . self::FOLDER;
        foreach (array_keys((array) $mailbox->get_folders()) as $path) {
            if (strcasecmp((string) $path, $name) === 0) { return (string) $path; }
        }
        if (!$create || !$conn->create_mailbox($name)) { return null; }
        $mailbox->folder_subscription($name, true);
        $this->cache->del('imap_folders_imap_' . $sid . '_');
        return $name;
    }

    public function process() {
        $post = $this->request->post;
        $results = [];
        if ($post['modern_action'] === 'snooze') {
            $kw = '$Snoozed-' . $post['modern_until'];
            foreach (modern_group_items(modern_parse_items($post['modern_items'])) as $sid => $folders) {
                $mailbox = Hm_IMAP_List::dump($sid) ? Hm_IMAP_List::get_connected_mailbox($sid, $this->cache) : null;
                $target = $mailbox && $mailbox->authed() && $mailbox->is_imap() ? $this->snooze_folder($mailbox, true, $sid) : null;
                foreach ($folders as $hex => $uids) {
                    $ok = false; $map = [];
                    if ($target !== null && hex2bin($hex) !== $target && $mailbox->select_folder(hex2bin($hex))) {
                        $conn = $mailbox->get_connection();
                        $conn->send_command('UID STORE ' . implode(',', $uids) . " +FLAGS ($kw)\r\n");
                        $conn->get_response(false, true);
                        $res = $mailbox->message_action(hex2bin($hex), 'MOVE', $uids, $target);
                        $ok = !empty($res['status']);
                        foreach ((array) ($res['responses'] ?? []) as $r) { if (isset($r['oldUid'], $r['newUid'])) { $map[(string) $r['oldUid']] = (string) $r['newUid']; } }
                    }
                    foreach ($uids as $u) {
                        $results[] = ['from' => "$sid:$hex:$u", 'ok' => $ok, 'to' => $ok && isset($map[$u]) ? "$sid:" . bin2hex($target) . ":{$map[$u]}" : null];
                    }
                }
            }
            $this->out('modern_snooze', ['results' => $results]);
            return;
        }
        // wake: due messages (or the given ones, now) go back to the Inbox, unread, keyword removed.
        $only = isset($post['modern_items']) ? modern_group_items(modern_parse_items($post['modern_items'])) : null;
        $now = gmdate('YmdHi');
        $woken = 0; $snoozed = [];
        foreach (array_keys(Hm_IMAP_List::dump() ?: []) as $sid) {
            if ($only !== null && !isset($only[$sid])) { continue; }
            $mailbox = Hm_IMAP_List::get_connected_mailbox($sid, $this->cache);
            if (!$mailbox || !$mailbox->authed() || !$mailbox->is_imap()) { continue; }
            $folder = $this->snooze_folder($mailbox, false, $sid);
            if ($folder === null || !$mailbox->select_folder($folder)) { continue; }
            $conn = $mailbox->get_connection();
            $conn->send_command("UID FETCH 1:* (UID FLAGS)\r\n");
            $flags = modern_parse_flag_rows($conn->get_response(false, true) ?: []);
            $due = [];
            foreach ($flags as $uid => $kws) {
                $when = null;
                foreach ((array) $kws as $k) { if (preg_match('/^\$Snoozed-(\d{12})$/', (string) $k, $m)) { $when = $m[1]; } }
                $forced = $only !== null && in_array((string) $uid, (array) ($only[$sid][bin2hex($folder)] ?? []), true);
                if ($forced || ($when !== null && $when <= $now) || ($when === null && $only === null)) { $due[(string) $uid] = $when; }
                elseif ($when !== null) { $snoozed[] = ['id' => "$sid:" . bin2hex($folder) . ":$uid", 'until' => $when]; }
            }
            foreach ($due as $uid => $when) {
                if ($when !== null) {
                    $conn->send_command("UID STORE $uid -FLAGS (\$Snoozed-$when)\r\n");
                    $conn->get_response(false, true);
                }
                $mailbox->message_action($folder, 'UNREAD', [$uid]);
                if (!empty($mailbox->message_action($folder, 'MOVE', [$uid], 'INBOX')['status'])) { $woken++; }
            }
        }
        $this->out('modern_snooze', ['woken' => $woken, 'snoozed' => $snoozed]);
    }
}
class Hm_Output_modern_snooze_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_snooze', ['error' => 'unavailable'])); }
}


/** How many scheduled messages remain after Cypht's sender ran. */
class Hm_Handler_modern_scheduled extends Hm_Handler_Module {
    public function process() {
        $this->out('modern_scheduled', ['pending' => (int) $this->get('scheduled_msg_count', 0)]);
    }
}
class Hm_Output_modern_scheduled_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_scheduled', ['error' => 'unavailable'])); }
}


/** The addresses (and *@domain entries) in Cypht's blocked_senders Sieve script for one account. */
function modern_blocked_list($handler, $account) {
    $client = get_sieve_client_factory($handler->config)->init($handler->user_config, $account, $handler->module_is_supported('nux'));
    if (!in_array('blocked_senders', (array) $client->listScripts(), true)) { return []; }
    $script = $client->getScript('blocked_senders');
    // Cypht's reader drops "*" from entries ("*@domain" comes back as "@domain"); compare without it.
    return $script === '' ? [] : array_values(array_map(fn ($x) => mb_strtolower(str_replace('*', '', $x)), array_filter((array) prepare_sieve_script($script), 'is_string')));
}

/**
 * Block sender, step 1 (decision: never toggle by accident). Cypht's block action is a toggle: run on an
 * already-blocked sender, it unblocks. This reads the current list first and only lets Cypht's handler run
 * when the state really needs to change. "status" never changes anything.
 */
class Hm_Handler_modern_block_pre extends Hm_Handler_Module {
    public function process() {
        $post = $this->request->post;
        $state = ['error' => null, 'sender' => null, 'target' => null, 'before' => null];
        unset($this->request->post['block_action']);   // Cypht's handler only acts if we set this below
        $account = Hm_IMAP_List::dump($post['imap_server_id'], true);
        if (!function_exists('get_sieve_client_factory') || !$this->user_config->get('enable_sieve_filter_setting', defined('DEFAULT_ENABLE_SIEVE_FILTER') ? DEFAULT_ENABLE_SIEVE_FILTER : false)) {
            $state['error'] = 'sieve_off';
        } elseif (!$account || empty($account['sieve_config_host'])) {
            $state['error'] = 'no_sieve';
        } else {
            $mailbox = Hm_IMAP_List::get_connected_mailbox($post['imap_server_id'], $this->cache);
            $from = $mailbox && $mailbox->authed() ? modern_peek_from($mailbox, hex2bin($post['folder']), $post['imap_msg_uid']) : null;
            $email = is_array($from) ? mb_strtolower((string) $from['email']) : '';
            if (filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
                $state['error'] = 'no_sender';
            } elseif (!modern_block_address_ok($email)) {
                $state['error'] = 'bad_sender';   // Not a plain address
            } else {
                $target = $post['scope'] === 'domain' ? '*@' . get_domain($email) : $email;
                if (!modern_block_address_ok($target)) { $state['error'] = 'bad_sender'; $this->out('modern_block_state', $state); return; }
                try {
                    $before = in_array(str_replace('*', '', $target), modern_blocked_list($this, $account), true);
                    $state = ['error' => null, 'sender' => $email, 'target' => $target, 'before' => $before];
                    $want = $post['modern_action'] === 'block' ? true : ($post['modern_action'] === 'unblock' ? false : null);
                    if ($want !== null && $want !== $before) {
                        $this->request->post['block_action'] = 'default';
                        $this->request->post['reject_message'] = '';
                    }
                } catch (Throwable $e) {
                    $state['error'] = 'sieve_unavailable';
                }
            }
        }
        $this->out('modern_block_state', $state);
    }
}

/** Block sender, step 2: report the list as it is now. */
class Hm_Handler_modern_block_post extends Hm_Handler_Module {
    public function process() {
        $state = (array) $this->get('modern_block_state', []);
        if (empty($state) || $state['error']) { $this->out('modern_block', ['error' => $state['error'] ?? 'unavailable']); return; }
        try {
            $now = in_array(str_replace('*', '', $state['target']), modern_blocked_list($this, Hm_IMAP_List::dump($this->request->post['imap_server_id'], true)), true);
        } catch (Throwable $e) {
            $this->out('modern_block', ['error' => 'sieve_unavailable']); return;
        }
        $this->out('modern_block', ['sender' => $state['sender'], 'target' => $state['target'], 'blocked' => $now, 'changed' => $now !== $state['before']]);
    }
}
class Hm_Output_modern_block_json extends Hm_Output_modern_base {
    protected function output() { $this->emit($this->get('modern_block', ['error' => 'unavailable'])); }
}

/** The From address of one message, read with BODY.PEEK so checking it never marks the message read. */
function modern_peek_from($mailbox, $folder, $uid) {
    if (!$mailbox->is_imap() || !$mailbox->select_folder($folder) || !preg_match('/^\d+$/D', (string) $uid)) { return null; }
    $conn = $mailbox->get_connection();
    $conn->send_command("UID FETCH $uid (BODY.PEEK[HEADER.FIELDS (FROM)])\r\n");
    $text = implode("\n", array_map(fn ($l) => is_array($l) ? implode(' ', array_map('strval', $l)) : (string) $l, $conn->get_response(false, true) ?: []));
    if (!preg_match('/(?:^|\s)From:[ \t]*(.+?)[ \t]*$/mi', preg_replace('/\n[ \t]+/', ' ', str_replace("\r", '', $text)), $m)) { return null; }
    return modern_parse_address($m[1]);
}
