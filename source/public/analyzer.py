import ast, json, re

def analyze_source(source):
    result = {'diagnostics': [], 'checks': [False] * 4}
    lines = source.splitlines()
    try:
        tree = ast.parse(source, filename='main.py')
    except SyntaxError as error:
        line = error.lineno or 1
        kind = 'syntax'
        title = 'Something in this line needs a second look'
        message = error.msg
        hint = 'Check the punctuation and spelling on this line. Python needs an exact structure.'
        example = ''
        if isinstance(error, IndentationError):
            kind = 'indentation'
            title = 'Your loop needs a body'
            message = 'Python uses indentation to know what belongs inside a loop. A comment does not count as a statement, so your first loop is still waiting for something to do.'
            hint = 'Add a statement beneath the first for loop, indented four more spaces. Try printing the line first to see what the loop gives you.'
            example = 'for line in file:\n    print(line.rstrip())'
            match = re.search(r'on line (\d+)', error.msg)
            if match: line = int(match.group(1))
            header = lines[line - 1].lstrip() if line <= len(lines) else ''
            if 'unexpected indent' in error.msg or 'unindent' in error.msg:
                title = 'Bring this indentation back into line'
                message = 'Python needs consistent indentation to group statements. This line is indented at a level Python does not expect.'
                hint = 'Align this statement with the other statements in the same block. Prefer four spaces per level, and avoid mixing tabs with spaces.'
                example = ''
            elif not header.startswith(('for ', 'while ', 'async for ')):
                title = 'This block needs a body'
                message = 'A statement ending in a colon needs an indented body. A comment does not count as an executable statement.'
                hint = 'Add the operation you want to perform on the next line, indented four more spaces. A temporary pass statement can also mark an unfinished block.'
                example = header + '\n    pass'
        elif 'expected' in error.msg and ':' in error.msg:
            title = 'A little punctuation goes a long way'
            hint = 'A for, if, def, or with statement ends in a colon. The indented body starts on the next line.'
            example = 'for line in file:\n    print(line)'
        result['diagnostics'].append(dict(line=line, severity='error', kind=kind, title=title, message=message, hint=hint, example=example))
        # Even incomplete code can show a safely opened file.
        result['checks'][0] = bool(re.search(r'with\s+open\(', source))
        return json.dumps(result)
    nodes = list(ast.walk(tree))
    opens = [n for n in nodes if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == 'open']
    result['checks'][0] = bool(opens)
    loops = [n for n in nodes if isinstance(n, ast.For)]
    result['checks'][1] = bool(loops)
    result['checks'][2] = any(isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == 'split' for n in nodes)
    result['checks'][3] = any(isinstance(n, ast.BinOp) and isinstance(n.op, ast.Div) for n in nodes) and any(isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == 'print' for n in nodes)
    for scope in [n for n in nodes if isinstance(n, ast.With)]:
        for item in scope.items:
            if not (isinstance(item.context_expr, ast.Call) and isinstance(item.context_expr.func, ast.Name) and item.context_expr.func.id == 'open' and isinstance(item.optional_vars, ast.Name)): continue
            name = item.optional_vars.id
            file_loops = [n for n in loops if isinstance(n.iter, ast.Name) and n.iter.id == name]
            for loop in file_loops:
                if loop.lineno > scope.end_lineno:
                    result['diagnostics'].append(dict(line=loop.lineno, severity='warning', kind='closed-file', title='This file has already been closed', message=f'The with block closes {name} when you leave its indentation. This loop is outside that block, so Python cannot read from it.', hint='Keep your counting inside the first loop. That also satisfies the assignment’s one-read requirement.', example='with open("ch08_textFile.txt", encoding="utf-8") as file:\n    for line in file:\n        words = line.split()'))
                elif loop is not file_loops[0]:
                    result['diagnostics'].append(dict(line=loop.lineno, severity='warning', kind='exhausted-file', title='You have already reached the end', message='A file is an iterator. After one loop reads all the lines, a second loop starts at the end and gets nothing.', hint='Count both lines and words during the same loop. There is no need to read the file again.', example='for line in file:\n    total_lines += 1\n    total_words += len(line.split())'))
                elif isinstance(loop.target, ast.Name) and loop.target.id in ['chars', 'char', 'character', 'characters']:
                    result['diagnostics'].append(dict(line=loop.lineno, severity='info', kind='lines', title='You are reading lines, not characters', message=f'The name {loop.target.id} is valid Python, but iterating over a file produces one whole line at a time. The variable’s name does not change what the loop reads.', hint='Try naming the variable line. Then line.split() will give you the words on that line.', example='for line in file:\n    words = line.split()'))
    if len(opens) > 1:
        result['diagnostics'].append(dict(line=opens[1].lineno, severity='warning', kind='multiple-reads', title='Aim for one pass through the file', message='This program contains multiple open() calls. If these read the same story, that would conflict with the lab’s one-read requirement.', hint='Keep running totals for lines and words in a single loop.', example='total_lines += 1\ntotal_words += len(line.split())'))
    return json.dumps(result)
