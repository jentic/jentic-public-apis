const fs = require('node:fs');
const {findReferences} = require('./find-path-item-refs');

const bot = 'github-actions[bot]';
const command = '/create-path-item-issue';
const marker = /^<!-- openapi-path-item-report:([A-Za-z0-9_-]+) -->\n/;

async function getReportComment(github, repo, number) {
  const comments = await github.paginate(github.rest.issues.listComments, {
    ...repo, issue_number: number, per_page: 100,
  });
  const comment = comments.find(item => item.user?.login === bot && marker.test(item.body ?? ''));
  if (!comment) return {};

  const [, encoded] = comment.body.match(marker);
  return {comment, metadata: JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))};
}

function formatFindings(findings) {
  const lines = findings.slice(0, 100).map(({spec, path, ref}) =>
    `${JSON.stringify(spec)}: ${JSON.stringify(path)} → ${JSON.stringify(ref)}`);
  const omitted = findings.length - lines.length;
  const details = lines.join('\n');
  return `~~~text\n${details.slice(0, 45000)}\n~~~`
    + (omitted || details.length > 45000 ? `\n\nShowing a partial list of ${findings.length} references.` : '');
}

async function saveReportComment(github, repo, number, comment, metadata, findings) {
  const encoded = Buffer.from(JSON.stringify(metadata)).toString('base64url');
  const body = [
    `<!-- openapi-path-item-report:${encoded} -->`,
    findings.length
      ? '**OpenAPI path item references remain**\n\nOperations behind these references may be missing from the catalog. Bundle the referenced path definitions in this PR to make the operations available.'
      : '**OpenAPI path item references resolved**\n\nThe checked specs no longer contain path item references.',
    findings.length ? formatFindings(findings) : '',
    metadata.issueNumber
      ? `Follow-up issue: #${metadata.issueNumber}`
      : findings.length
        ? `${metadata.origin ? 'The author of the triggering issue or a repository admin' : 'A repository admin'} can comment with \`${command}\` to open a follow-up issue.`
        : '',
  ].filter(Boolean).join('\n\n');

  if (comment) {
    if (comment.body !== body) {
      await github.rest.issues.updateComment({...repo, comment_id: comment.id, body});
    }
  } else {
    await github.rest.issues.createComment({...repo, issue_number: number, body});
  }
}

async function reportImport({github, context}) {
  const findings = JSON.parse(fs.readFileSync(process.env.PATH_REF_REPORT, 'utf8'));
  const number = Number(process.env.PR_NUMBER);
  const {comment, metadata: previous} = await getReportComment(github, context.repo, number);
  if (!findings.length && !comment) return;

  const issue = context.eventName === 'issues' ? context.payload.issue : null;
  const metadata = {
    specs: [...new Set(findings.map(({spec}) => spec))],
    origin: issue ? {number: issue.number, authorId: issue.user.id} : null,
    issueNumber: previous?.issueNumber ?? null,
  };
  await saveReportComment(github, context.repo, number, comment, metadata, findings);
}

async function isAuthorized(github, repo, actor, origin) {
  if (origin && actor.id === origin.authorId) return true;
  try {
    const {data} = await github.rest.repos.getCollaboratorPermissionLevel({...repo, username: actor.login});
    return data.permission === 'admin';
  } catch (error) {
    if (error.status === 404) return false;
    throw error;
  }
}

async function scanSpec(github, repo, spec, ref) {
  let file;
  try {
    ({data: file} = await github.rest.repos.getContent({
      ...repo, path: spec, ref, mediaType: {format: 'object'},
    }));
  } catch (error) {
    if (error.status === 404) return [];
    throw error;
  }
  if (file.type !== 'file') return [];

  // The contents API does not include inline content for files over 1 MB.
  const blob = file.encoding === 'base64'
    ? file
    : (await github.rest.git.getBlob({...repo, file_sha: file.sha})).data;
  if (blob.encoding !== 'base64') throw new Error(`Could not read the OpenAPI file ${spec}.`);
  const document = JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8'));
  return findReferences(document, spec);
}

async function createFollowUp({github, context, core}) {
  const {issue, comment: request} = context.payload;
  if (!issue?.pull_request || request?.user?.type !== 'User' || request.body.trim() !== command) return;

  const repo = context.repo;
  const number = issue.number;
  const {comment, metadata} = await getReportComment(github, repo, number);
  if (!comment || !await isAuthorized(github, repo, request.user, metadata.origin)) return;

  const params = {...repo, pull_number: number};
  const {data: pr} = await github.rest.pulls.get(params);
  if (pr.state !== 'open' || pr.user?.login !== bot || pr.head.repo?.id !== pr.base.repo.id) return;

  const findings = [];
  // Read only the reported specs at the PR head, even if a generated spec matches the base.
  for (const spec of metadata.specs) {
    for (const finding of await scanSpec(github, repo, spec, pr.head.sha)) findings.push(finding);
  }

  const issueMarker = `<!-- openapi-path-item-issue:${number} -->`;
  if (findings.length && !metadata.issueNumber) {
    // Recover the issue if an earlier run created it but could not update the comment.
    const issues = await github.paginate(github.rest.issues.listForRepo, {
      ...repo, creator: bot, state: 'all', since: pr.created_at, per_page: 100,
    });
    const existing = issues.find(item => !item.pull_request && item.user?.login === bot
      && item.body?.startsWith(`${issueMarker}\n`));
    metadata.issueNumber = existing?.number ?? null;
  }

  const {data: current} = await github.rest.pulls.get(params);
  if (current.state !== 'open' || current.head.sha !== pr.head.sha) {
    core.notice('The PR changed during the scan. Post the command again to check the latest revision.');
    return;
  }

  if (findings.length && !metadata.issueNumber) {
    const body = [
      issueMarker,
      `Bundle the remaining OpenAPI path item references reported in PR #${number}.`,
      metadata.origin ? `Triggering issue: #${metadata.origin.number}` : '',
      formatFindings(findings),
    ].filter(Boolean).join('\n\n');
    const {data: created} = await github.rest.issues.create({
      ...repo, title: `Bundle OpenAPI path item references from PR #${number}`, body,
    });
    metadata.issueNumber = created.number;
  }

  await saveReportComment(github, repo, number, comment, metadata, findings);
  if (metadata.issueNumber) core.notice(`Follow-up issue #${metadata.issueNumber}`);
}

module.exports = {reportImport, createFollowUp};
