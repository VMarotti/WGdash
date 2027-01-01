#!/usr/bin/env python3
"""Le frasi in italiano che il server (app.py e wgdash-helper) manda alle pagine o scrive nel registro (10.1).

  python3 packaging/lingua/frasi_server.py          quelle che mancano in wgdash/lingua_en.json: chiave <tab> file:riga
  python3 packaging/lingua/frasi_server.py tutte    tutte quante

Le frasi con valori dentro ("%s", somme) portano ${0}, ${1}... al loro posto, come nel dizionario."""
import ast
import json
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "wgdash")
LOGS = {"print", "compile", "search", "findall", "fullmatch", "match", "send_header", "get", "startswith", "ArgumentParser", "add_argument"}
# non arrivano nelle pagine: nome di un servizio di Checkmk, intestazioni, protocolli, errori interni, stampe del servizio
HIDDEN = re.compile(r"^(Proxmox VE VM Info|temperatura letta|storico non valido|sottocomando non consentito|corpo|Bearer realm|nessun indirizzo|helper occupato|"
                    r"troppi tentativi|token non valido|non autorizzato|Serve un contenuto JSON\.|Messaggio troppo grande\.|Dati non validi\.|Coordinate non valide|"
                    r"La posizione si puo' mandare|Troppi invii|Abruzz|Aosta|Friuli|The Marches|Trentino|Valle d'Aosta|SAMEORIGIN|camera=|non trovato|Cookie$|Host$|Vary$|"
                    r"Location$|Connection$|Secure$|Authorization$|Accept$|Android$|Windows$|Linux$|ATTENZIONE: nessun utente|Address$|Persistent|Errore interno$|Roma$|"
                    r"login fallito|conferma password fallita|storico illeggibile|connessione scartata|errore interno:|wgdash)")
WORD = re.compile(r"[a-zàèéìòù']{2,}", re.I)


def key_of(node):
    n = [0]

    def val():
        n[0] += 1
        return "${%d}" % (n[0] - 1)

    def run(x):
        if isinstance(x, ast.Constant):
            return x.value if isinstance(x.value, str) else val()
        if isinstance(x, ast.BinOp) and isinstance(x.op, ast.Add):
            return run(x.left) + run(x.right)
        if isinstance(x, ast.BinOp) and isinstance(x.op, ast.Mod) and isinstance(x.left, ast.Constant) and isinstance(x.left.value, str):
            return re.sub(r"%[-+0-9.]*[sdrfg]", lambda m: val(), x.left.value).replace("%%", "%")
        return val()
    return run(node)


def inner(x):
    """I valori di una frase: quello che key_of ha sostituito con ${n}."""
    if isinstance(x, ast.BinOp) and isinstance(x.op, ast.Add):
        return inner(x.left) + inner(x.right)
    if isinstance(x, ast.BinOp) and isinstance(x.op, ast.Mod) and isinstance(x.left, ast.Constant) and isinstance(x.left.value, str):
        return list(x.right.elts) if isinstance(x.right, ast.Tuple) else [x.right]
    return [] if isinstance(x, ast.Constant) else list(ast.iter_child_nodes(x)) if isinstance(x, ast.BinOp) else [x]


def scan(path):
    tree, docs, out = ast.parse(open(path, encoding="utf-8").read()), set(), []
    for x in ast.walk(tree):
        if isinstance(x, (ast.Module, ast.FunctionDef, ast.ClassDef)) and x.body and isinstance(x.body[0], ast.Expr) and isinstance(x.body[0].value, ast.Constant):
            docs.add(id(x.body[0].value))

    def visit(x):
        if id(x) in docs:
            return
        if isinstance(x, ast.Call):
            f = x.func.attr if isinstance(x.func, ast.Attribute) else getattr(x.func, "id", "")
            if f in LOGS:
                return
        if isinstance(x, ast.BinOp) and isinstance(x.op, (ast.Add, ast.Mod)) or isinstance(x, ast.Constant) and isinstance(x.value, str):
            out.append((key_of(x), x.lineno))
            for y in inner(x):                      # le frasi dentro i valori: "a" se ... altrimenti "b", argomenti di un'altra frase
                visit(y)
            return
        for y in ast.iter_child_nodes(x):
            visit(y)
    visit(tree)
    return out


def phrases():
    seen = {}
    for f in ("app.py", "wgdash-helper"):
        for k, line in scan(os.path.join(ROOT, f)):
            t = re.sub(r"\$\{\d+\}", " ", k)
            if HIDDEN.search(k) or re.search(r"[<>\\{]\w|^\s*[\[(]|\?P|^/|^\w+=", re.sub(r"\$\{\d+\}", "", k)):
                continue
            if len(WORD.findall(t)) >= 2 and " " in t.strip() or re.fullmatch(r"[A-Z][a-zàèéìòù]{4,}\.?", k):
                seen.setdefault(k, "%s:%d" % (f, line))
    return seen


if __name__ == "__main__":
    every = sys.argv[1:] == ["tutte"]
    try:
        d = json.load(open(os.path.join(ROOT, "lingua_en.json"), encoding="utf-8"))
        done = set(d["frasi"]) | set(d["registro"]) | set(d["luoghi"]) | set(d["uguali"])
    except (OSError, ValueError, KeyError):
        done = set()
    miss = [(k, w) for k, w in phrases().items() if every or k not in done]
    for k, w in miss:
        print(repr(k)[1:-1] + "\t" + w)
    sys.exit(1 if miss and not every else 0)
