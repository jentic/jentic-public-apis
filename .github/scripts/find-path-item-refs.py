#!/usr/bin/env python3
"""Report path-item references left in generated OpenAPI documents."""
import json
import pathlib
import sys


def find_references(root):
    findings = []
    for spec in sorted(pathlib.Path(root).glob('*/openapi.json')):
        with spec.open(encoding='utf-8') as stream:
            document = json.load(stream)
        for path, item in document.get('paths', {}).items():
            if isinstance(item, dict) and isinstance(item.get('$ref'), str):
                findings.append({'spec': str(spec), 'path': path, 'ref': item['$ref']})
    return findings


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('Usage: find-path-item-refs.py API_DIRECTORY OUTPUT_JSON')
    findings = find_references(sys.argv[1])
    pathlib.Path(sys.argv[2]).write_text(json.dumps(findings, ensure_ascii=True), encoding='utf-8')
    print(f'Found {len(findings)} path item references')
