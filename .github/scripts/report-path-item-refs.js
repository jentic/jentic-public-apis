module.exports = async ({github, context, core}) => {
// Run by actions/github-script after the import PR is created.
const fs = require('fs');
const crypto = require('crypto');
const findings = JSON.parse(fs.readFileSync(process.env.PATH_REF_REPORT, 'utf8'));
if (!findings.length) return;

const identity = process.env.API_PATH;
const marker = `<!-- path-item-refs:${crypto.createHash('sha256').update(identity).digest('hex')} -->`;
const issues = await github.paginate(github.rest.issues.listForRepo, {
  ...context.repo, state: 'open', per_page: 100,
});
if (issues.some(issue => !issue.pull_request && (issue.body || '').includes(marker))) {
  core.info(`An open issue already reports path item references for ${identity}.`);
  return;
}
// Limit untrusted spec content to stay below GitHub's issue body limit.
const entries = findings.slice(0, 100).map(({spec, path, ref}) =>
  `- ${JSON.stringify(spec)}: ${JSON.stringify(path)} → ${JSON.stringify(ref)}`);
const omitted = findings.length - entries.length;
let details = entries.join('\n').slice(0, 45000);
if (omitted) details += `\n- ${omitted} additional references omitted.`;
const body = `${marker}\nAn imported OpenAPI document contains path item references. These may prevent consumers from discovering operations if the targets are not available or bundled. Check each reference and bundle the definitions when possible.\n\nAPI directory: ${JSON.stringify(identity)}\nSource: ${process.env.SPEC_URL}\nImport or replacement PR: ${process.env.PR_URL}\n\n${details}`;
const issue = await github.rest.issues.create({
  ...context.repo, title: `Review OpenAPI path item references: ${identity}`.slice(0, 250), body,
});
core.notice(`Created issue ${issue.data.html_url}`);

};
