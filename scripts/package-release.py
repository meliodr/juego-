"""Empaqueta una compilación Vite para jugarla con el servidor local de Node."""

import argparse
import hashlib
import json
import re
import tempfile
import zipfile
from pathlib import Path


SCRIPT_DIR = Path(__file__).resolve().parent
LOCAL_MODELS = (
    "assets/hero-v49/H01-muscular.glb",
    "assets/bahia-vector-v47r/Bahia_Vector_V47R_Malecon_18_piezas.glb",
)
LOCAL_DIRS = ("assets/hero-v49/", "assets/bahia-vector-v47r/", "audio/descargas/")


def collect_build(dist, version, local):
    files = {p.relative_to(dist).as_posix(): p for p in dist.rglob("*") if p.is_file()}
    if "index.html" not in files:
        raise ValueError("Falta dist/index.html. Ejecuta npm run build.")
    index = files["index.html"].read_text(encoding="utf-8")
    if f"<title>IMPACT: BEYOND {version}</title>" not in index:
        raise ValueError("La versión de dist/index.html y package.json debe coincidir.")
    entrypoints = re.findall(r'(?:src|href)="\./([^"]+)"', index)
    if not any(entry.endswith(".js") for entry in entrypoints) or not set(entrypoints) <= files.keys():
        raise ValueError("La compilación debe contener los archivos de entrada del juego.")
    if local:
        if not all(model in files for model in LOCAL_MODELS):
            raise ValueError("La edición local requiere los modelos H01 y Bahía Vector.")
        if not any(name.startswith("audio/descargas/") and name.endswith(".mp3") for name in files):
            raise ValueError("Falta la colección musical de la edición local.")
    elif any(name.casefold().startswith(LOCAL_DIRS) for name in files):
        raise ValueError("El directorio público contiene recursos de la edición local.")
    if files.keys() & {"Jugar.cmd", "abrir-juego.cjs", "LEEME.txt"}:
        raise ValueError("Los archivos del lanzador se añaden al empaquetar.")
    return files


def launch_files(version, local):
    target = SCRIPT_DIR / "launcher"
    port = "4285" if local else "4286"
    edition = ("Edición local con H01, Bahía Vector y la colección de doce canciones."
               if local else "Edición web con el héroe procedural y la música original del juego.")
    readme = f"""IMPACT: BEYOND {version}
{edition}

Extrae el ZIP y abre Jugar.cmd con Node.js 22 o 24 instalado.
También puedes ejecutar node abrir-juego.cjs y abrir http://127.0.0.1:{port}/.
Mantén el servidor abierto mientras juegas. Ctrl+C lo cierra.
Las partidas se guardan en el navegador para la dirección y el puerto del juego.

En el menú, pulsa Iniciar partida. M abre el atlas con destinos y viajes rápidos.
F activa el vuelo, W + Shift acelera y X frena. En tierra, J golpea y G levanta.

Panadería Alba     http://127.0.0.1:{port}/?prueba=panaderia
Meteorito          http://127.0.0.1:{port}/?prueba=meteorito
Caldera de Lumbre  http://127.0.0.1:{port}/?prueba=volcan
Kaiju de Central   http://127.0.0.1:{port}/?coloso=kaiju
"""
    server = (target / "abrir-juego.cjs").read_text(encoding="utf-8")
    batch = (target / "Jugar.cmd").read_text(encoding="ascii")
    return {
        "Jugar.cmd": batch.replace("\n", "\r\n").encode("ascii"),
        "abrir-juego.cjs": server.replace("__VERSION__", version).replace("__PORT__", port).encode("utf-8"),
        "LEEME.txt": readme.replace("\n", "\r\n").encode("utf-8"),
    }


def package(project, dist, output, edition):
    version = json.loads((project / "package.json").read_text(encoding="utf-8"))["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?", version):
        raise ValueError("La versión de package.json no es válida para el nombre del ZIP.")
    if output.resolve().is_relative_to(dist.resolve()):
        raise ValueError("El directorio de salida debe estar fuera de la compilación.")
    name = f"IMPACT-BEYOND-{version}-{edition}"
    local = edition == "local-completa"
    entries = collect_build(dist, version, local) | launch_files(version, local)
    output.mkdir(parents=True, exist_ok=True)
    destination = output / (name + ".zip")
    with tempfile.NamedTemporaryFile(dir=output, delete=False) as temp:
        pending = Path(temp.name)
    try:
        with zipfile.ZipFile(pending, "w") as archive:
            for relative, source in sorted(entries.items()):
                # ZipInfo's fixed date and permissions keep local timestamps out of the ZIP.
                info = zipfile.ZipInfo(f"{name}/{relative}")
                info.create_system = 3
                info.external_attr = 0o100644 << 16
                data = source.read_bytes() if isinstance(source, Path) else source
                archive.writestr(info, data, zipfile.ZIP_DEFLATED, compresslevel=9)
        with zipfile.ZipFile(pending) as archive:
            corrupt = archive.testzip()
            if corrupt:
                raise ValueError(f"El ZIP tiene un archivo dañado: {corrupt}")
        pending.replace(destination)
    finally:
        pending.unlink(missing_ok=True)
    with destination.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    print(f"{destination}\n{len(entries)} archivos | {destination.stat().st_size} bytes | SHA-256 {digest}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=SCRIPT_DIR.parent, help="Carpeta con package.json")
    parser.add_argument("--dist", type=Path, help="Compilación (por defecto PROJECT/dist)")
    parser.add_argument("--output", type=Path, required=True, help="Directorio de destino del ZIP")
    parser.add_argument("--edition", choices=("web", "local-completa"), default="web")
    args = parser.parse_args()
    try:
        package(args.project, args.dist or args.project / "dist", args.output, args.edition)
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
