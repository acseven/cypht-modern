# Not built or published by CI: releases ship as a tarball (docs/DEPLOY.md, "Release").
# The official Cypht image plus the api_json module, with the client built from source.
# Build from the repository root:
#   docker build -f deploy/Dockerfile -t cypht-modern:2026.12.1 .
# Base images are pinned by tag and digest. Cypht 2.15.0 is the release the module targets
# (the lab runs the same release and patch, lab/SETUP.md). To move to a newer Cypht, change
# the tag and digest together, then run the lab suites (docs/DEPLOY.md, "Upgrading Cypht").
ARG NODE_IMAGE=node:22.23.5-alpine3.23@sha256:6868d4695b947ee120bffaa463fecd68cde370d7bfec92955e7c8ac576b4f475
ARG CYPHT_IMAGE=cypht/cypht:2.15.0@sha256:3ba9247d42aa2906ab94eb49cf72bcef5914fe1b89e833d5a95b2644a9677c18

FROM ${NODE_IMAGE} AS client
WORKDIR /src
COPY client/package.json client/package-lock.json client/
RUN cd client && npm ci --ignore-scripts
COPY client/ client/
COPY modules/ modules/
RUN cd client && npm run build

FROM ${CYPHT_IMAGE}
# Cypht's entrypoint runs config_gen.php at start; it picks the module up when CYPHT_MODULES lists api_json.
COPY --from=client /src/modules/api_json /usr/local/share/cypht/modules/api_json
# Upstream Cypht PR 2174 (Outlook.com OAuth), not in 2.15.0. The build fails if it does not apply exactly.
# The image has .env, not .env.example, so that hunk is pointed at .env. Drop with the Cypht release that has it (docs/DEPLOY.md).
COPY deploy/patches/cypht-pr2174-outlook.patch /tmp/cypht-pr2174-outlook.patch
RUN cd /usr/local/share/cypht \
    && sed 's# b/\.env\.example# b/.env#; s# a/\.env\.example# a/.env#' /tmp/cypht-pr2174-outlook.patch \
       | patch -p1 --forward --fuzz=0 --no-backup-if-mismatch \
    && rm -f /tmp/cypht-pr2174-outlook.patch \
    && grep -q 'consumers/oauth2/v2.0/authorize' config/oauth2.php \
    && grep -q 'consumers/oauth2/v2.0/authorize' .env
# Classic list defaults for new users (docs/DEPLOY.md, "List defaults"); existing users keep their saved values.
ENV DEFAULT_SETTING_ALL_SINCE="-6 weeks" \
    DEFAULT_SETTING_ALL_PER_SOURCE=50 \
    DEFAULT_SETTING_ALL_EMAIL_SINCE="-6 weeks" \
    DEFAULT_SETTING_ALL_EMAIL_PER_SOURCE=50 \
    DEFAULT_SETTING_UNREAD_SINCE="-6 weeks" \
    DEFAULT_SETTING_UNREAD_PER_SOURCE=50 \
    DEFAULT_SETTING_FLAGGED_SINCE="-6 weeks" \
    DEFAULT_SETTING_FLAGGED_PER_SOURCE=50 \
    DEFAULT_SETTING_SENT_SINCE="-6 weeks" \
    DEFAULT_SETTING_SENT_PER_SOURCE=50 \
    DEFAULT_SETTING_DRAFT_SINCE="-6 weeks" \
    DEFAULT_SETTING_DRAFT_PER_SOURCE=50 \
    DEFAULT_SETTING_JUNK_SINCE="-6 weeks" \
    DEFAULT_SETTING_JUNK_PER_SOURCE=50 \
    DEFAULT_SETTING_TRASH_SINCE="-6 weeks" \
    DEFAULT_SETTING_TRASH_PER_SOURCE=50 \
    DEFAULT_SETTING_TAGS_SINCE="-6 weeks" \
    DEFAULT_SETTING_TAGS_PER_SOURCE=50 \
    DEFAULT_SETTING_SNOOZED_SINCE="-6 weeks" \
    DEFAULT_SETTING_SNOOZED_PER_SOURCE=50
