"""Coordinator for pinned ceiling-layout runs. Only named, stage-owned actions."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import yaml

ROOT = Path.cwd()
CLI = Path('core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py')
sys.path.insert(0, str(CLI.parent.resolve()))
import release_guard
import os
import knowledge_binding

def require(ok, message):
    if not ok:
        raise ValueError(message)

def local(file):
    path = ROOT / file
    require(path.resolve() == path and path.is_relative_to(ROOT), 'Unsafe project path')
    return path.relative_to(ROOT)

def sha(path):
    return hashlib.sha256(local(path).read_bytes()).hexdigest()

def bound(ref):
    path = local(ref['path'])
    require(sha(path) == ref['sha256'], 'Changed artifact '+str(path))
    return path

def read(path):
    return yaml.safe_load(local(path).read_bytes())

def invoke(script, *args):
    proc = subprocess.run([sys.executable, str(local(script)), *map(str,args)],capture_output=True,text=True)
    if proc.returncode:
        raise ValueError(str(script)+' '+proc.stderr[-1200:]+' '+proc.stdout[-450:])
    return json.loads(proc.stdout) if proc.stdout.strip() else None

def cli(name, *args):
    return invoke(CLI, name,'--project-root','.', *args)

def summary(path):
    return cli('summarize-artifact','--artifact',path)

class Run:
    def __init__(self,path,version):
        self.run=local(path)
        self.file=self.run/'manifest.yaml'
        require(summary(self.file)['sha256']==version,'Manifest changed')
        self.m=read(self.file)
        self.task=self.m['task']['task_id']
        self.store=self.m['task']['store_id']
        self.id=self.m['run']['run_id']
        require(self.run==Path('.codex/tasks')/self.task/'runs'/self.id,'Wrong run')
        require(self.m['run']['domain_skill_pack']=='ceiling_layout_pack','Unsupported pack')
        require(not self.m.get('production_block'),'Recovery required')
        self.stage=next(s['id'] for s in self.m['stages'] if s['status']!='completed')
        self.pack=Path('domain_skill_packs/ceiling_layout_pack')
        require(sha(self.pack/'manifest.yaml')==self.m['run']['domain_skill_pack_manifest_sha256'],'Pack changed')
        self.spec=read(self.pack/'manifest.yaml')
        release_guard.require_stage(ROOT,self.m,self.stage)
        require(len(self.m['inputs'])==1,'Only floor-plan intake supported')
        ref=self.m['inputs'][0]
        self.source=bound(ref)
        require(ref['role']=='target-floor-plan-source' and self.source.parent==Path('.codex/tasks')/self.task/'asset-store'/self.store,'Invalid input role')
        self.dispatch=cli('stage-knowledge','--run',self.run,'--stage',self.stage)
        env=self.dispatch['environment']
        require(set(env)==set(knowledge_binding.DISPATCH_KEYS) and env['STORE_DRAWING_STAGE']==self.stage
                and Path(env['STORE_DRAWING_RUN'])==ROOT/self.run,'Invalid knowledge dispatch')
        os.environ.update(env)
        self.out=local(self.run/'artifacts/target'/self.stage)
        self.out.mkdir(parents=True,exist_ok=True)

    def action(self,name,*args):
        target=(self.pack/self.spec['command_registry'][name]['implementation']).resolve()
        operation=hashlib.sha256(json.dumps([name,*map(str,args)]).encode()).hexdigest()
        journal=local(self.run/'tmp/drawing-coordinator'/operation)
        if journal.exists():
            for record in read(journal)['outputs']:
                bound(record)
            return
        invoke(target,*args)
        paths=[local(p) for p in args if isinstance(p,Path) and self.out in p.parents and p.is_file()]
        if name=='equipment_candidate_extraction':
            paths.append(self.out/'equipment.v001/candidate.json')
        require(paths,'No action outputs')
        journal.parent.mkdir(parents=True,exist_ok=True)
        with journal.open('x') as f:
            json.dump({'outputs':[{'path':str(path),'sha256':sha(path)} for path in paths]},f)

    def knowledge(self,key):
        ref=self.spec['fixed_knowledge'][key]
        return bound({**ref,'path':(self.pack/ref['path']).resolve()})

    def identity(self,skill):
        return ['--task-id',self.task,'--store-id',self.store,'--store-role','target',
                '--producer-skill',skill,'--skill-version',self.spec['skill_versions'][skill],
                '--coordinate-configuration','default','--share-scope','project']

    def extract(self):
        require(self.stage=='prepare_target_ceiling','Wrong stage')
        spec=self.spec['stage_contracts'][self.stage]['shared_artifacts'][0]
        key=[*self.identity('cad-extractor'),'--artifact-role','target-design-cad',
             '--selector',spec['selector'],'--source','target-floor-plan-source='+str(self.source)]
        def resolve():
            return cli('resolve-shared',*key,'--run',self.run)
        lookup=resolve()
        if lookup['status']=='miss':
            base=self.out/'cad.v001'
            receipt=base/'layouts/001-model/bundle-complete.v001.json'
            if not base.exists():
                result=invoke('core_skills/cad-extractor/scripts/cad_extractor.py','extract',self.source,
                              '--output-mode','bundle','--include-annotations','-o',base/'layouts')
                require(result['status']=='success' and len(result['outputs'])==1 and local(result['outputs'][0]['completion_receipt'])==receipt,'Incomplete extraction')
                (base/'terminal.json').write_text(json.dumps(result))
            require((base/'terminal.json').is_file() and receipt.is_file(),'Missing extraction receipt')
            layout=receipt.parent
            paths={'target-design-cad:cad-region-json/v1':layout/'cad-region.v001.json',
                   'target-design-primary-preview:image/png':layout/'primary-preview.v001.png',
                   'target-design-normalized-dxf:application/dxf':base/'normalized.v001.dxf'}
            completed=read(receipt)
            require(completed['status']=='completed' and completed['layout'].lower()=='model','Invalid CAD model')
            for field in ('cad_parse_count','preview_render_count'):
                require(completed['performance'][field]==1,'Unexpected CAD passes')
            for keyname, path in zip(('cad_json','primary_preview','normalized_dxf'),paths.values()):
                item=completed['outputs'][keyname]
                require(item['sha256']==sha(path) and item['bytes']==path.stat().st_size,'Invalid CAD output')
            require(sha(base/'normalized.v001.dxf')==self.m['inputs'][0]['sha256'],'Input changed')
            cli('publish-shared',*key,'--origin-run',self.id,
                *[item for slot,path in paths.items() for item in ('--output',slot+'='+str(path))])
            lookup=resolve()
        require(lookup['status']=='hit','Invalid CAD binding')
        return {'stage':self.stage,'cad':lookup['cache_status'],'version':sha(self.file),'layers':summary(bound(lookup['outputs']['target-design-cad']))['cad_summary']['layers']}

    def prepare(self, choices):
        require(self.stage=='prepare_target_ceiling','Wrong stage')
        refs=self.m['accepted_artifacts']
        cad=bound(refs['target-design-cad'])
        image=bound(refs['target-design-primary-preview'])
        tax=self.knowledge('space_taxonomy')
        role='target-recognition-scope'
        common=[*self.identity('recognize-store-spaces'),'--source','cad-json='+str(cad),
                '--config','space-taxonomy='+str(tax),'--run',self.run]
        lookup=cli('resolve-shared',*common,'--artifact-role',role,
                   '--shared-result-contract','store-recognition-scope/v1',
                   '--selector','model-primary-with-annotations-verified-envelope')
        def out(name):
            return self.out/(name+'.v001.json')
        scope=out(role).with_suffix('.yaml')
        if lookup['status']=='hit':
            scope=bound(lookup['outputs'][role])
        else:
            require(lookup['status']=='miss','Ambiguous scope')
            layers={row['name'] for row in summary(cad)['cad_summary']['layers']}
            perimeter=choices.pop('perimeter','')
            require(set(choices)=={'walls','columns','doors','candidates','labels'},'Unsupported scope')
            opts=[]
            for key,values in choices.items():
                require(isinstance(values,list) and all(v in layers and not v.startswith('-') for v in values),'Invalid CAD layer')
                for v in values:
                    if key in ('walls','columns','doors'):
                        opts.extend(['--layer','construction_structures.'+key+'='+v])
                    else:
                        opts.extend(['--candidate-layer' if key=='candidates' else '--label-layer',v])
            require(choices['walls'] and choices['candidates'],'Missing layer evidence')
            # Primary summary excludes bound annotations and nested text. Use the
            # same inventory that the Core equipment admission validator uses.
            scripts=(self.pack/self.spec['command_registry']['equipment_review_preparation']['implementation']).resolve().parent
            sys.path.insert(0,str(scripts))
            import prepare_equipment_review
            rec=prepare_equipment_review.load_recognizer()
            document=json.loads(cad.read_bytes())
            labels=rec._equipment_text_labels(rec.iter_entities(document),{},document.get('blocks',[]))
            for layer in sorted(({row['label_layer'] for row in labels}&layers)-set(choices['labels'])):
                opts.extend(['--label-layer',layer])
            if perimeter:
                require(perimeter in layers and perimeter not in choices['walls'],'Invalid boundary layer')
                drawing=json.loads(cad.read_bytes())['content']['primary_drawing']
                lines=drawing['layers'][perimeter]['entities']
                require(len(lines)==1 and lines[0]['type']=='LWPOLYLINE','Ambiguous perimeter')
                if not lines[0]['data']['closed']:
                    opts.extend(['--store-envelope-handle','wall-closed-outline:'+lines[0]['dxf']['handle']])
            draft=out('scope-draft').with_suffix('.yaml')
            spec=['--cad-json',cad,'--taxonomy',tax,'--decision-id','cad-policy-'+sha(cad)[:16]]
            self.action('target_recognition_scope_draft','draft',*spec,*opts,
                        '--candidate-blocking-policy','relevant_only','--output',draft)
            self.action('target_recognition_scope_finalization','finalize',*spec,
                        '--draft',draft,'--method','deterministic_policy','--output',scope)
        key=[*common,'--selector','model-primary-with-annotations','--config','recognition-scope='+str(scope)]
        space='target-space-semantics'
        con='target-construction-structures'
        pair=cli('resolve-shared-bundle',*key,'--shared-result-contract','store-plan-recognition/v1',
                 '--component',space+'=space_semantics','--component',con+'=construction_structures')
        eq=cli('resolve-shared',*self.identity('recognize-store-spaces'),'--run',self.run,'--source','cad-json='+str(cad),'--selector','model-primary-with-annotations','--artifact-role','equipment-physical-v2',
               '--shared-result-contract','store-equipment-accepted-bundle/v2','--discover-compatible-equipment')
        require(eq['status']=='miss','Equipment '+eq['status']+': cold extraction forbidden')
        require(pair['status']=='miss' and {i['artifact_role'] for i in pair['missing_components']}=={space,con},
                'Reusable components detected: cold recognition forbidden')
        req=out('requirements')
        report=out('resolution')
        primary=['--cad-region',cad,'--primary-preview',image,'--recognition-scope',scope]
        self.action('target_ceiling_input_resolution',*primary,'--rules',self.knowledge('rules'),
                    '--requirements-output',req,'--report-output',report)
        recognition=[cad,'--taxonomy',tax,'--recognition-scope',scope]
        self.action('store_recognition_preflight','preflight',*recognition,'--profile','space_semantics',
                    '--profile','construction_structures','--profile','equipment_and_furniture',
                    '--drawing-type','ceiling_layout','-o',out('recognition-preflight'))
        construction=out('construction')
        self.action('store_recognition_preflight',*recognition,'--profile','construction_structures','-o',construction)
        candidate=self.out/'equipment.v001/candidate.json'
        self.action('equipment_candidate_extraction','extract-candidate','--cad-json',cad,
                    '--recognition-scope',scope,'--include-reviewed-inserts','--output',candidate.parent)
        request=out('equipment-request')
        overlay=self.out/'equipment.v001.png'
        self.action('equipment_review_preparation','prepare','--cad-json',cad,'--primary-image',image,
                    '--equipment-candidate',candidate,'--overlay-output',overlay,'--request-output',request)
        zone=out('zoning')
        self.action('store_space_zoning_request_preparation','--plan-image',image,'--cad-json',cad,
                    '--taxonomy',tax,'--construction-structures',construction,
                    '--equipment-candidate',candidate,'--recognition-scope',scope,'--output',zone)
        ledger=out('ledger')
        common=[*primary,'--construction',construction,'--equipment-request',request,'--equipment-candidate',candidate]
        self.action('ceiling_opening_source_ledger',*common,'--output',ledger)
        package=out('prepared')
        self.action('target_ceiling_preparation',*common,'--requirements',req,'--resolution-report',report,
                    '--equipment-overlay',overlay,'--functional-zone-request',zone,'--opening-ledger',ledger,'--output',package)
        self.finalize('prepare-target-ceiling',{'target-floor-plan-source':self.source},{
            'target-design-cad':cad,'target-design-primary-preview':image,role:scope,
            'ceiling-recognition-requirements':req,'target-input-resolution-report':report,
            'target-functional-zone-vision-request':zone,con:construction,'equipment-candidate':candidate,
            'equipment-classification-request':request,'equipment-candidate-overlay':overlay,
            'ceiling-opening-source-ledger':ledger,'prepared-ceiling-inputs':package})
        for key in knowledge_binding.DISPATCH_KEYS:
            os.environ.pop(key,None)
        for shared in [role,con]:
            cli('publish-declared-shared','--run',self.run,'--stage',self.stage,'--artifact-role',shared)
        return {'stage':self.stage,'version':sha(self.file)}

    def finalize(self,skill,inputs,outputs):
        cli('stage-knowledge','--run',self.run,'--stage',self.stage,'--check')
        required=self.spec['stage_contracts'][self.stage]['required_outputs']
        args=['--run',self.run,'--stage',self.stage,'--producer-agent','project-orchestrator',
              '--producer-instance','drawing-coordinator','--skill',skill,
              '--handoff','handoffs/drawing-coordinator/'+self.stage+'.yaml']
        for key,path in inputs.items():
            args.extend(['--input',key+'='+str(path)])
        for row in required:
            slot=row['slot']
            args.extend(['--output',slot+':'+row['schema']+'='+str(outputs[slot])])
        require(cli('finalize-stage',*args)['handoff_sha256'],'Missing stage handoff')

if __name__=='__main__':
    current=Run(*sys.argv[1:3])
    print(json.dumps({'extract':current.extract,'prepare_target_ceiling':lambda:current.prepare(json.loads(sys.argv[4]))}[sys.argv[3]](),ensure_ascii=False))
