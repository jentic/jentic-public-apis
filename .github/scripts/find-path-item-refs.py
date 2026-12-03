#!/usr/bin/env python3
"""Report path-item references left in generated OpenAPI documents."""
import json
import pathlib
import sys


def find_references(source_root, target_root):
    findings = []
    for spec in sorted(source_root.glob('*/openapi.json')):
        with spec.open(encoding='utf-8') as stream:
            document = json.load(stream)
        target_spec = target_root / spec.relative_to(source_root)
        for path, item in document.get('paths', {}).items():
            if isinstance(item, dict) and isinstance(item.get('$ref'), str):
                findings.append({'spec': str(target_spec), 'path': path, 'ref': item['$ref']})
    return findings


if __name__ == '__main__':
    if len(sys.argv) != 4:
        sys.exit('Usage: find-path-item-refs.py SOURCE_API_DIRECTORY TARGET_API_DIRECTORY OUTPUT_JSON')
    source_root, target_root, report = map(pathlib.Path, sys.argv[1:])
    findings = find_references(source_root, target_root)
    report.write_text(json.dumps(findings, ensure_ascii=True), encoding='utf-8')
    print(f'Found {len(findings)} path item references')
