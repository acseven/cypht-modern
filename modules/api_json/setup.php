<?php

/**
 * api_json: JSON endpoints for the Cypht Modern client.
 *
 * Design rules (see docs/DECISIONS.md):
 *  - Only NEW pages (ajax_modern_*). Existing Cypht pages and their output are untouched.
 *  - Every page is built with setup_base_ajax_page(), so Cypht's own login, session,
 *    request-key (CSRF), method and origin checks run first.
 *  - Data comes from Cypht's existing handlers; this module only serialises it.
 *  - Output is an explicit allow-list of fields built by pure functions in functions.php.
 *    Handler data is never passed through wholesale.
 *
 * Copyright (C) 2026 Cypht Modern contributors. Licensed under LGPL-2.1-or-later.
 */

if (!defined('DEBUG_MODE')) { die(); }

handler_source('api_json');
output_source('api_json');

/* Accounts and folders */
setup_base_ajax_page('ajax_modern_accounts', 'core');
add_handler('ajax_modern_accounts', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_accounts', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_accounts', 'imap_oauth2_token_check', true, 'imap');
add_handler('ajax_modern_accounts', 'close_session_early', true, 'core');
add_handler('ajax_modern_accounts', 'modern_accounts', true);
add_output('ajax_modern_accounts', 'modern_accounts_json', true);

/* Message list (combined inbox, unread, flagged, a single folder), paged */
setup_base_ajax_page('ajax_modern_list', 'core');
add_handler('ajax_modern_list', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_list', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_list', 'imap_oauth2_token_check', true, 'imap');
// The list writes no session state, so release the lock before its IMAP work.
add_handler('ajax_modern_list', 'close_session_early', true, 'core');
add_handler('ajax_modern_list', 'modern_list_page', true);
add_handler('ajax_modern_list', 'save_imap_cache', true, 'imap');
add_output('ajax_modern_list', 'modern_list_json', true);

/* Read / unread / flag / unflag */
setup_base_ajax_page('ajax_modern_flag', 'core');
add_handler('ajax_modern_flag', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_flag', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_flag', 'imap_oauth2_token_check', true, 'imap');
add_handler('ajax_modern_flag', 'modern_flag', true);
add_handler('ajax_modern_flag', 'save_imap_cache', true, 'imap');
add_handler('ajax_modern_flag', 'close_session_early', true, 'core');
add_output('ajax_modern_flag', 'modern_flag_json', true);

/* Image proxy: remote images of one message, fetched by the server (read-only fetch of the message). */
setup_base_ajax_page('ajax_modern_images', 'core');
add_handler('ajax_modern_images', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_images', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_images', 'imap_oauth2_token_check', true, 'imap');
// Release the lock before fetching the message; nothing below writes the session.
add_handler('ajax_modern_images', 'close_session_early', true, 'core');
add_handler('ajax_modern_images', 'imap_message_content', true, 'imap');
add_handler('ajax_modern_images', 'save_imap_cache', true, 'imap');
add_handler('ajax_modern_images', 'modern_images', true);
add_output('ajax_modern_images', 'modern_images_json', true);

/* Move, copy, trash, archive, delete. */
setup_base_ajax_page('ajax_modern_move', 'core');
add_handler('ajax_modern_move', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_move', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_move', 'imap_oauth2_token_check', true, 'imap');
add_handler('ajax_modern_move', 'modern_move', true);
add_handler('ajax_modern_move', 'save_imap_cache', true, 'imap');
add_handler('ajax_modern_move', 'close_session_early', true, 'core');
add_output('ajax_modern_move', 'modern_move_json', true);

/* Compose: identities, send, drafts and attachments, all through Cypht's own SMTP and IMAP code. */
setup_base_ajax_page('ajax_modern_identities', 'core');
add_handler('ajax_modern_identities', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_identities', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_identities', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_identities', 'add_smtp_servers_to_page_data', true, 'smtp');
add_handler('ajax_modern_identities', 'compose_profile_data', true, 'profiles');
add_handler('ajax_modern_identities', 'close_session_early', true, 'core');
add_handler('ajax_modern_identities', 'modern_identities', true);
add_output('ajax_modern_identities', 'modern_identities_json', true);

setup_base_ajax_page('ajax_modern_send', 'core');
add_handler('ajax_modern_send', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_send', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_send', 'imap_oauth2_token_check', true, 'imap');
add_handler('ajax_modern_send', 'modern_compose_type', true);   // must run first: Cypht's SMTP loader fixes the type from settings
add_handler('ajax_modern_send', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_send', 'add_smtp_servers_to_page_data', true, 'smtp');
add_handler('ajax_modern_send', 'compose_profile_data', true, 'profiles');
add_handler('ajax_modern_send', 'modern_special_defaults', true);
add_handler('ajax_modern_send', 'process_compose_form_submit', true, 'smtp');
add_handler('ajax_modern_send', 'imap_mark_as_answered', true, 'imap');
add_handler('ajax_modern_send', 'imap_save_sent', true, 'imap');
add_handler('ajax_modern_send', 'imap_unflag_on_send', true, 'imap');
add_handler('ajax_modern_send', 'save_imap_cache', true, 'imap');
add_handler('ajax_modern_send', 'modern_send_result', true);
add_output('ajax_modern_send', 'modern_send_json', true);

setup_base_ajax_page('ajax_modern_draft', 'core');
add_handler('ajax_modern_draft', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_draft', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_draft', 'imap_oauth2_token_check', true, 'imap');
add_handler('ajax_modern_draft', 'modern_compose_type', true);   // must run first: Cypht's SMTP loader fixes the type from settings
add_handler('ajax_modern_draft', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_draft', 'compose_profile_data', true, 'profiles');
add_handler('ajax_modern_draft', 'modern_special_defaults', true);
add_handler('ajax_modern_draft', 'smtp_save_draft', true, 'smtp');
add_handler('ajax_modern_draft', 'save_imap_cache', true, 'imap');
add_handler('ajax_modern_draft', 'modern_send_result', true);
add_output('ajax_modern_draft', 'modern_send_json', true);

setup_base_ajax_page('ajax_modern_attach', 'core');
add_handler('ajax_modern_attach', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_attach', 'load_smtp_servers_from_config', true, 'smtp');   // loads Cypht's attachment helpers
add_handler('ajax_modern_attach', 'modern_attach', true);
add_handler('ajax_modern_attach', 'close_session_early', true, 'core');
add_output('ajax_modern_attach', 'modern_attach_json', true);

/* Search, tags and folders. */
// setup.php is required inside Cypht's config builder, so no loose variables here: a "$mod" would
// overwrite the builder's own loop variable and stop this module's assets from being copied (found in testing).
(function () {
    foreach (['ajax_modern_search' => 'modern_search', 'ajax_modern_tag' => 'modern_tag', 'ajax_modern_folder' => 'modern_folder', 'ajax_modern_folders' => 'modern_folders', 'ajax_modern_related' => 'modern_related', 'ajax_modern_snooze' => 'modern_snooze'] as $page => $handler) {
        setup_base_ajax_page($page, 'core');
        add_handler($page, 'modern_guard', true, 'api_json', 'login', 'after');
        add_handler($page, 'load_imap_servers_from_config', true, 'imap');
        add_handler($page, 'imap_oauth2_token_check', true, 'imap');
        // The search writes no session state, so release the lock before its IMAP work.
        if ($page === 'ajax_modern_search') { add_handler($page, 'close_session_early', true, 'core'); }
        add_handler($page, $handler, true, 'api_json');
        add_handler($page, 'save_imap_cache', true, 'imap');
        if ($page !== 'ajax_modern_search') { add_handler($page, 'close_session_early', true, 'core'); }
        add_output($page, $handler . '_json', true, 'api_json');
    }
})();

/* Preview lines: the client asks for them after the list is on screen. Read-only (BODY.PEEK, nothing is
   marked read) and slow, so the session is closed before the handler: other requests never wait on it, and the
   handler must not write to the session. No save_imap_cache. */
setup_base_ajax_page('ajax_modern_previews', 'core');
add_handler('ajax_modern_previews', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_previews', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_previews', 'imap_oauth2_token_check', true, 'imap');
add_handler('ajax_modern_previews', 'close_session_early', true, 'core');
add_handler('ajax_modern_previews', 'modern_previews', true, 'api_json');
add_output('ajax_modern_previews', 'modern_previews_json', true, 'api_json');

/* Attachments: download or preview a part; copy parts into the composer (forward, reopened drafts). */
(function () {
    foreach (['ajax_modern_part' => 'modern_part', 'ajax_modern_reattach' => 'modern_reattach'] as $page => $handler) {
        setup_base_ajax_page($page, 'core');
        add_handler($page, 'modern_guard', true, 'api_json', 'login', 'after');
        add_handler($page, 'load_imap_servers_from_config', true, 'imap');
        add_handler($page, 'imap_oauth2_token_check', true, 'imap');
        if ($page === 'ajax_modern_reattach') { add_handler($page, 'load_smtp_servers_from_config', true, 'smtp'); }
        // The part download writes no session state, so release the lock first.
        if ($page === 'ajax_modern_part') { add_handler($page, 'close_session_early', true, 'core'); }
        add_handler($page, $handler, true, 'api_json');
        add_handler($page, 'save_imap_cache', true, 'imap');
        if ($page !== 'ajax_modern_part') { add_handler($page, 'close_session_early', true, 'core'); }
        add_output($page, $handler . '_json', true, 'api_json');
    }
})();

/* Contact suggestions for the recipient fields, from every contact source Cypht has enabled
   (handlers of modules that aren't enabled are skipped by Cypht). */
setup_base_ajax_page('ajax_modern_contacts', 'core');
add_handler('ajax_modern_contacts', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_contacts', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_contacts', 'load_contacts', true, 'contacts');
add_handler('ajax_modern_contacts', 'load_local_contacts', true, 'local_contacts');
add_handler('ajax_modern_contacts', 'load_carddav_contacts', true, 'carddav_contacts');
add_handler('ajax_modern_contacts', 'load_ldap_contacts', true, 'ldap_contacts');
add_handler('ajax_modern_contacts', 'load_gmail_contacts', true, 'gmail_contacts');
add_handler('ajax_modern_contacts', 'modern_contacts', true, 'api_json');
add_handler('ajax_modern_contacts', 'close_session_early', true, 'core');
add_output('ajax_modern_contacts', 'modern_contacts_json', true, 'api_json');

/* Send scheduled messages that are due (Cypht's own sender), while the app is open. */
setup_base_ajax_page('ajax_modern_scheduled', 'core');
add_handler('ajax_modern_scheduled', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_scheduled', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_scheduled', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_scheduled', 'compose_profile_data', true, 'profiles');
add_handler('ajax_modern_scheduled', 'send_scheduled_messages', true, 'smtp');
add_handler('ajax_modern_scheduled', 'modern_scheduled', true, 'api_json');
add_handler('ajax_modern_scheduled', 'close_session_early', true, 'core');
add_output('ajax_modern_scheduled', 'modern_scheduled_json', true, 'api_json');

/* Block sender through Cypht's own Sieve block list (sievefilters module), without accidental unblocks. */
setup_base_ajax_page('ajax_modern_block', 'core');
add_handler('ajax_modern_block', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_block', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_block', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_block', 'modern_block_pre', true, 'api_json');
add_handler('ajax_modern_block', 'sieve_block_unblock_script', true, 'sievefilters');
add_handler('ajax_modern_block', 'modern_block_post', true, 'api_json');
add_handler('ajax_modern_block', 'close_session_early', true, 'core');
add_output('ajax_modern_block', 'modern_block_json', true, 'api_json');

/* Create, edit, delete or default an identity: Cypht's own profile store. */
setup_base_ajax_page('ajax_modern_identity', 'core');
add_handler('ajax_modern_identity', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_identity', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_identity', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_identity', 'compose_profile_data', true, 'profiles');
add_handler('ajax_modern_identity', 'modern_identity', true, 'api_json');
add_handler('ajax_modern_identity', 'close_session_early', true, 'core');
add_output('ajax_modern_identity', 'modern_identity_json', true, 'api_json');

/* Edit a signature: stored in the Cypht profile, in Cypht's own format. */
setup_base_ajax_page('ajax_modern_signature', 'core');
add_handler('ajax_modern_signature', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_signature', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_signature', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_signature', 'compose_profile_data', true, 'profiles');
add_handler('ajax_modern_signature', 'modern_signature', true, 'api_json');
add_handler('ajax_modern_signature', 'close_session_early', true, 'core');
add_output('ajax_modern_signature', 'modern_signature_json', true, 'api_json');

/* Connection test for the settings screen. Not cached: it should reflect the server now. */
setup_base_ajax_page('ajax_modern_test', 'core');
add_handler('ajax_modern_test', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_test', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_test', 'imap_oauth2_token_check', true, 'imap');
add_handler('ajax_modern_test', 'load_smtp_servers_from_config', true, 'smtp');
add_handler('ajax_modern_test', 'add_smtp_servers_to_page_data', true, 'smtp');
add_handler('ajax_modern_test', 'compose_profile_data', true, 'profiles');
add_handler('ajax_modern_test', 'close_session_early', true, 'core');
add_handler('ajax_modern_test', 'modern_test', true, 'api_json');
add_output('ajax_modern_test', 'modern_test_json', true, 'api_json');

/* Cypht's own pages (settings, accounts, contacts, …) in the same look, with a way back. */
add_module_to_all_pages('output', 'modern_classic_css', false, 'api_json', 'header_css', 'after');
add_module_to_all_pages('output', 'modern_classic_js', false, 'api_json', 'page_js', 'after');
add_module_to_all_pages('output', 'modern_return_link', true, 'api_json', 'content_start', 'after');

/* Settings of the new interface, stored in Cypht's user settings.
   No save_user_data here: it also runs after a halt, and a refused request halts before
   load_user_data, so it would copy an empty config over the session (found in testing). */
setup_base_ajax_page('ajax_modern_settings', 'core');
add_handler('ajax_modern_settings', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_settings', 'modern_settings', true);
add_handler('ajax_modern_settings', 'close_session_early', true, 'core');
add_output('ajax_modern_settings', 'modern_settings_json', true);

/* The bare address opens the new interface (operator's choice); a good save returns where you were. */
add_handler('home', 'modern_land', true, 'api_json', 'login', 'after');
add_handler('save', 'modern_save_return', true, 'api_json', 'process_save_form', 'after');

/* Save now. No close_session_early before the handler: it clears changed_settings in the session. */
setup_base_ajax_page('ajax_modern_save', 'core');
add_handler('save', 'modern_save_tag', true, 'api_json', 'process_save_form', 'after');
/* The brute_force lockout, before Cypht checks the password (nothing happens when that set is off). */
add_handler('save', 'modern_lock_save', true, 'api_json', 'process_save_form', 'before');
add_handler('change_password', 'modern_lock_change', true, 'api_json', 'process_change_password', 'before');
add_handler('recover_settings', 'modern_lock_recover', true, 'api_json', 'process_recover_settings_form', 'before');
add_module_to_all_pages('handler', 'modern_lock_logout', true, 'api_json', 'logout', 'before');
/* These two rewrite the stored row as well: without this, the session's own change would look like another session's. */
add_handler('change_password', 'modern_save_tag', true, 'api_json', 'load_user_data', 'after');
add_handler('recover_settings', 'modern_save_tag', true, 'api_json', 'load_user_data', 'after');
add_handler('ajax_modern_save', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_save', 'modern_save', true);
add_handler('ajax_modern_save', 'close_session_early', true, 'core');
add_output('ajax_modern_save', 'modern_save_json', true);

/* Versions and update notice. No mailbox is opened. The release check is Cypht's own
   (version_upgrade_checker: cached in the session, honours DISABLE_VERSION_CHECK). */
setup_base_ajax_page('ajax_modern_about', 'core');
add_handler('ajax_modern_about', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_about', 'version_upgrade_checker', true, 'core');
add_handler('ajax_modern_about', 'close_session_early', true, 'core');
add_handler('ajax_modern_about', 'modern_about', true);
add_output('ajax_modern_about', 'modern_about_json', true);

/* One message */
setup_base_ajax_page('ajax_modern_message', 'core');
add_handler('ajax_modern_message', 'modern_guard', true, 'api_json', 'login', 'after');
add_handler('ajax_modern_message', 'load_imap_servers_from_config', true, 'imap');
add_handler('ajax_modern_message', 'imap_oauth2_token_check', true, 'imap');
// Release the lock before fetching; the token check already saved a renewed token, and
// with the session closed save_imap_servers could store nothing, so it is gone.
add_handler('ajax_modern_message', 'close_session_early', true, 'core');
add_handler('ajax_modern_message', 'imap_message_content', true, 'imap');
add_handler('ajax_modern_message', 'modern_sender_check', true);
add_handler('ajax_modern_message', 'save_imap_cache', true, 'imap');
add_output('ajax_modern_message', 'modern_message_json', true);

/* The Modern client shell: a full page that loads the built app. */
add_handler('modern', 'login', false, 'core');
add_handler('modern', 'default_page_data', true, 'core');
add_handler('modern', 'load_user_data', true, 'core');
add_handler('modern', 'language', true, 'core');
add_handler('modern', 'date', true, 'core');
add_handler('modern', 'http_headers', true, 'core');
add_handler('modern', 'modern_page_headers', true, 'api_json', 'http_headers', 'after');
add_output('modern', 'modern_shell', false);

/* The stored version at sign-in. Last, so every page above that loads user data gets it. */
add_module_to_all_pages('handler', 'modern_save_baseline', true, 'api_json', 'load_user_data', 'after');

return array(
    'allowed_pages' => array(
        'modern',
        'ajax_modern_accounts',
        'ajax_modern_list',
        'ajax_modern_message',
        'ajax_modern_flag',
        'ajax_modern_about',
        'ajax_modern_images',
        'ajax_modern_settings',
        'ajax_modern_move',
        'ajax_modern_identities',
        'ajax_modern_identity',
        'ajax_modern_send',
        'ajax_modern_draft',
        'ajax_modern_attach',
        'ajax_modern_search',
        'ajax_modern_tag',
        'ajax_modern_folder',
        'ajax_modern_folders',
        'ajax_modern_test',
        'ajax_modern_signature',
        'ajax_modern_part',
        'ajax_modern_reattach',
        'ajax_modern_related',
        'ajax_modern_contacts',
        'ajax_modern_snooze',
        'ajax_modern_scheduled',
        'ajax_modern_block',
        'ajax_modern_save',
        'ajax_modern_previews',
    ),
    'allowed_output' => array(
        /* One JSON string per response. Cypht's output filter would otherwise
         * stringify booleans and numbers inside arrays. */
        'modern' => array(FILTER_UNSAFE_RAW, false),
    ),
    /* Namespaced so no other module's filters apply; shapes are checked by modern_valid_args. */
    'allowed_post' => array(
        'modern_cursor' => FILTER_UNSAFE_RAW,
        'modern_limit' => FILTER_UNSAFE_RAW,
        'modern_uids' => FILTER_UNSAFE_RAW,
        'modern_action' => FILTER_UNSAFE_RAW,
        'modern_settings' => FILTER_UNSAFE_RAW,
        'modern_items' => FILTER_UNSAFE_RAW,
        'modern_dest' => FILTER_UNSAFE_RAW,
        'modern_format' => FILTER_UNSAFE_RAW,
        'modern_remove' => FILTER_UNSAFE_RAW,
        'modern_query' => FILTER_UNSAFE_RAW,
        'modern_scope' => FILTER_UNSAFE_RAW,
        'modern_tag' => FILTER_UNSAFE_RAW,
        'modern_name' => FILTER_UNSAFE_RAW,
        'modern_parent' => FILTER_UNSAFE_RAW,
        'modern_profile' => FILTER_UNSAFE_RAW,
        'modern_sig' => FILTER_UNSAFE_RAW,
        'modern_address' => FILTER_UNSAFE_RAW,
        'modern_replyto' => FILTER_UNSAFE_RAW,
        'modern_smtp' => FILTER_UNSAFE_RAW,
        'modern_remark' => FILTER_UNSAFE_RAW,
        'modern_role' => FILTER_UNSAFE_RAW,
        'modern_part' => FILTER_UNSAFE_RAW,
        'modern_parts' => FILTER_UNSAFE_RAW,
        'modern_mode' => FILTER_UNSAFE_RAW,
        'modern_ids' => FILTER_UNSAFE_RAW,
        'modern_until' => FILTER_UNSAFE_RAW,
        'modern_pass' => FILTER_UNSAFE_RAW,
        'modern_force' => FILTER_UNSAFE_RAW,
        'modern_load' => FILTER_UNSAFE_RAW,
        'modern_return' => FILTER_UNSAFE_RAW,
        'scope' => FILTER_UNSAFE_RAW,
    ),
);
