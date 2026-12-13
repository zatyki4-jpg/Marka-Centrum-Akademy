from pathlib import Path
import runpy,sys
sys.path.insert(0,str(Path(__file__).resolve().parent/"deployments/sale59"))
runpy.run_path(str(Path(__file__).resolve().parent/'deployments/sale59/release.py'),run_name='__main__')
