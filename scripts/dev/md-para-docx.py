"""Converte um Markdown simples em .docx (python-docx). Sem pandoc na estação.

    python -I scripts/dev/md-para-docx.py <entrada.md> <saida.docx>

Cobre o que as notas técnicas usam: títulos (#..####), parágrafos, listas com
- ou 1., tabelas no formato GitHub, negrito (**x**), código em linha (`x`) e
linhas horizontais (---). Links viram só o texto. Não interpreta HTML.
"""
import re
import sys

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.shared import Pt


def runs(paragrafo, texto):
    texto = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", texto)
    partes = re.split(r"(\*\*[^*]+\*\*|`[^`]+`)", texto)
    for p in partes:
        if not p:
            continue
        if p.startswith("**") and p.endswith("**"):
            paragrafo.add_run(p[2:-2]).bold = True
        elif p.startswith("`") and p.endswith("`"):
            r = paragrafo.add_run(p[1:-1])
            r.font.name = "Consolas"
            r.font.size = Pt(9)
        else:
            paragrafo.add_run(p)


def celulas(linha):
    return [c.strip() for c in linha.strip().strip("|").split("|")]


def main(entrada, saida):
    doc = Document()
    estilo = doc.styles["Normal"]
    estilo.font.name = "Calibri"
    estilo.font.size = Pt(11)
    linhas = open(entrada, encoding="utf-8").read().splitlines()
    i = 0
    while i < len(linhas):
        l = linhas[i]
        if not l.strip():
            i += 1
            continue
        m = re.match(r"^(#{1,4})\s+(.*)$", l)
        if m:
            doc.add_heading(re.sub(r"[*`]", "", m.group(2)), level=len(m.group(1)) - 1 if len(m.group(1)) > 1 else 0)
            i += 1
            continue
        if l.strip() == "---":
            doc.add_paragraph("_" * 40)
            i += 1
            continue
        if l.strip().startswith("|") and i + 1 < len(linhas) and re.match(r"^\s*\|?\s*:?-{3,}", linhas[i + 1]):
            cab = celulas(l)
            i += 2
            corpo = []
            while i < len(linhas) and linhas[i].strip().startswith("|"):
                corpo.append(celulas(linhas[i]))
                i += 1
            t = doc.add_table(rows=1, cols=len(cab))
            t.style = "Table Grid"
            t.alignment = WD_TABLE_ALIGNMENT.CENTER
            for j, c in enumerate(cab):
                p = t.rows[0].cells[j].paragraphs[0]
                runs(p, f"**{c}**" if c else "")
            for linha in corpo:
                cells = t.add_row().cells
                for j in range(len(cab)):
                    runs(cells[j].paragraphs[0], linha[j] if j < len(linha) else "")
            doc.add_paragraph()
            continue
        m = re.match(r"^(\s*)([-*]|\d+\.)\s+(.*)$", l)
        if m:
            estilo_lista = "List Number" if m.group(2)[0].isdigit() else "List Bullet"
            if len(m.group(1)) >= 2:
                estilo_lista += " 2"
            runs(doc.add_paragraph(style=estilo_lista), m.group(3))
            i += 1
            continue
        texto = [l.strip()]
        i += 1
        while i < len(linhas) and linhas[i].strip() and not re.match(r"^(#{1,4}\s|\s*[-*]\s|\s*\d+\.\s|\s*\|)", linhas[i]) and linhas[i].strip() != "---":
            texto.append(linhas[i].strip())
            i += 1
        runs(doc.add_paragraph(), " ".join(texto))
    doc.save(saida)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
