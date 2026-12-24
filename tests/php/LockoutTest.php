<?php
use PHPUnit\Framework\TestCase;

/* Just enough of Cypht to run the two handlers that check a password. */
if (!class_exists('Hm_Handler_Module')) {
    class Hm_Handler_Module {
        public $request, $session, $config, $user_config, $enabled = true, $output = [];
        public function module_is_supported($n) { return $this->enabled && $n === 'brute_force'; }
        public function out($k, $v) { $this->output[$k] = $v; }
    }
    class Hm_Output_Module {}
}
if (!class_exists('Hm_User_Config_File')) { class Hm_User_Config_File {} }
if (!class_exists('Hm_Msgs')) { class Hm_Msgs { static $all = []; static function add($m, $t = 'success') { self::$all[] = $m; } } }
if (!class_exists('Hm_Brute_Force_Tracker')) {
    class Hm_Brute_Force_Tracker {
        static $locked = [], $calls = [], $throw = false;
        public function __construct($config) { if (self::$throw) { throw new RuntimeException('db'); } }
        public function make_key($p, $v) { return "$p:$v"; }
        public function is_locked($k, $max) { return in_array($k, self::$locked, true); }
        public function clean_expired($d) {}
        public function record_failures($keys, $max, $d) { self::$calls[] = ['fail', $keys, $max, $d]; }
        public function clear_many($keys) { self::$calls[] = ['clear', $keys]; }
    }
}
require_once __DIR__ . '/../../modules/api_json/modules.php';

final class LockoutTest extends TestCase {
    private const KEYS = ['ip:192.0.2.1', 'user:someone'];

    protected function setUp(): void {
        Hm_Brute_Force_Tracker::$locked = Hm_Brute_Force_Tracker::$calls = Hm_Msgs::$all = [];
        Hm_Brute_Force_Tracker::$throw = false;
    }

    private function handler($class, array $post, $enabled = true) {
        $h = new $class();
        $h->enabled = $enabled;
        $h->request = (object) ['post' => $post, 'server' => ['REMOTE_ADDR' => '192.0.2.1']];
        $h->session = new class {
            public $auths = 0;
            public function get($k, $d = null) { return $k === 'username' ? 'someone' : ($k === 'user_data' ? ['a' => 1] : $d); }
            public function auth($u, $p) { $this->auths++; return $p === 'right'; }
        };
        $h->config = new class { public function get($k, $d = null) { return $d; } };
        $h->user_config = new Hm_User_Config_File();
        return $h;
    }

    /** The save stops right after a right password here (the stub has no storage): only the lockout is under test. */
    private function save($pass, $enabled = true) {
        $h = $this->handler('Hm_Handler_modern_save', ['modern_pass' => $pass], $enabled);
        try { $h->process(); } catch (Error $e) {}
        return $h;
    }

    public function testLockedRefusesBeforeAuth(): void {
        foreach (self::KEYS as $key) {
            Hm_Brute_Force_Tracker::$locked = [$key];
            $h = $this->save('right');
            $this->assertSame(['ok' => false, 'error' => 'locked'], $h->output['modern_save']);
            $this->assertSame(0, $h->session->auths);
        }
        $this->assertSame([], Hm_Brute_Force_Tracker::$calls);
    }

    public function testWrongPasswordRecordsTheModulesKeysAndLimits(): void {
        $this->assertSame(['ok' => false, 'error' => 'wrong_password'], $this->save('wrong')->output['modern_save']);
        $this->assertSame([['fail', self::KEYS, 5, 900]], Hm_Brute_Force_Tracker::$calls);
    }

    public function testRightPasswordClears(): void {
        $this->save('right');
        $this->assertSame([['clear', self::KEYS]], Hm_Brute_Force_Tracker::$calls);
    }

    public function testSetNotEnabledOrTrackerFailingLeavesThePasswordCheckAsBefore(): void {
        Hm_Brute_Force_Tracker::$locked = self::KEYS;
        $this->assertSame('wrong_password', $this->save('wrong', false)->output['modern_save']['error']);
        Hm_Brute_Force_Tracker::$throw = true;
        $this->assertSame('wrong_password', $this->save('wrong')->output['modern_save']['error']);
        $this->assertSame([], Hm_Brute_Force_Tracker::$calls);
    }

    public function testCyphtsPages(): void {
        $pages = ['Hm_Handler_modern_lock_save' => 'password', 'Hm_Handler_modern_lock_change' => 'old_pass',
            'Hm_Handler_modern_lock_recover' => 'new_password_recover', 'Hm_Handler_modern_lock_logout' => 'password'];
        foreach ($pages as $class => $field) {
            $button = $class === 'Hm_Handler_modern_lock_logout' ? ['save_and_logout' => true] : [];
            $this->setUp();
            $this->handler($class, $button + [$field => 'wrong'])->process();
            $this->assertSame([['fail', self::KEYS, 5, 900]], Hm_Brute_Force_Tracker::$calls, $class);
            Hm_Brute_Force_Tracker::$locked = self::KEYS;
            $h = $this->handler($class, $button + [$field => 'right', 'other' => 'kept']);
            $h->process();
            $this->assertSame($button + ['other' => 'kept'], $h->request->post, 'no password left for Cypht to check');
            $this->assertSame(0, $h->session->auths);
            $this->assertSame(['Too many wrong passwords. Wait a few minutes, then try again.'], Hm_Msgs::$all);
            $off = $this->handler($class, $button + [$field => 'right'], false);
            $off->process();
            $this->assertSame([$button + [$field => 'right'], 0], [$off->request->post, $off->session->auths]);
        }
    }

    public function testLogoutHandlerLeavesAPlainPasswordPostAlone(): void {
        $h = $this->handler('Hm_Handler_modern_lock_logout', ['password' => 'wrong']);
        $h->process();
        $this->assertSame([0, []], [$h->session->auths, Hm_Brute_Force_Tracker::$calls]);
    }

    public function testCyphtsPagesRunTheCheckBeforeCyphtsHandler(): void {
        foreach (['handler_source', 'output_source', 'add_handler', 'add_output', 'setup_base_ajax_page', 'setup_base_page', 'handler_runs_after_halt', 'add_module_to_all_pages'] as $f) {
            if (!function_exists($f)) { eval("function $f(...\$a) { \$GLOBALS['setup_calls'][] = ['$f', \$a]; }"); }
        }
        $GLOBALS['setup_calls'] = [];
        require __DIR__ . '/../../modules/api_json/setup.php';
        $got = [];
        foreach ($GLOBALS['setup_calls'] as [$f, $a]) {
            if ($f === 'add_handler' && str_starts_with($a[1], 'modern_lock_')) { $got[] = [$a[0], $a[1], $a[4], $a[5]]; }
            if ($f === 'add_module_to_all_pages' && str_starts_with($a[1], 'modern_lock_')) { $got[] = ['all', $a[1], $a[4], $a[5]]; }
        }
        $this->assertSame([['save', 'modern_lock_save', 'process_save_form', 'before'],
            ['change_password', 'modern_lock_change', 'process_change_password', 'before'],
            ['recover_settings', 'modern_lock_recover', 'process_recover_settings_form', 'before'],
            ['all', 'modern_lock_logout', 'logout', 'before']], $got);
    }
}
