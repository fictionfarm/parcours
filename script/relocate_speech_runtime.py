"""Make the copied CPython build metadata and dylib identity relocatable."""
import ast
from pathlib import Path
import subprocess
import sys

runtime = Path(sys.argv[1]).resolve()
config = runtime / "lib/python3.12/_sysconfigdata__darwin_darwin.py"
tree = ast.parse(config.read_text())
assignment = next(node for node in tree.body if isinstance(node, ast.Assign)
                  and any(isinstance(name, ast.Name) and name.id == "build_time_vars" for name in node.targets))
values = ast.literal_eval(assignment.value)
original_prefix = values["prefix"]
marker = "@PARCOURS_PYTHON_PREFIX@"
values = {key: value.replace(original_prefix, marker) if isinstance(value, str) else value
          for key, value in values.items()}
config.write_text(
    "# Relocatable CPython configuration for the bundled speech runtime.\nimport sys as _sys\n"
    + "build_time_vars = " + repr(values) + "\n"
    + "build_time_vars = {k: v.replace('@PARCOURS_PYTHON_PREFIX@', _sys.base_prefix) "
      "if isinstance(v, str) else v for k, v in build_time_vars.items()}\n"
)
subprocess.run(["/usr/bin/install_name_tool", "-id", "@rpath/libpython3.12.dylib",
                str(runtime / "lib/libpython3.12.dylib")], check=True)
