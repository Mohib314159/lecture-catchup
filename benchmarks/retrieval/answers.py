"""Answers for prompts.json, written by the open weights of the model built into Edge, on this machine's processor.
Usage: python3 answers.py <folder with prompts.json> <folder with the model>     writes replies.json (about 13 minutes on 4 cores)
Needs torch and transformers, and microsoft/Aion-1.0-Instruct-2.3B from Hugging Face. Its own code runs, so read it first."""
import json, os, sys

os.environ['HF_HUB_OFFLINE'] = '1'
import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

folder, weights = sys.argv[1:3]
tok = AutoTokenizer.from_pretrained(weights, padding_side='left', trust_remote_code=True)
model = AutoModelForCausalLM.from_pretrained(weights, trust_remote_code=True, dtype=torch.bfloat16).eval()


def ask(items, longest):
    """items: (id, system, user). Several at a time, shortest first."""
    texts = sorted(((i, tok.apply_chat_template([{'role': 'system', 'content': s}, {'role': 'user', 'content': u}], add_generation_prompt=True, tokenize=False)) for i, s, u in items), key=lambda x: len(x[1]))
    out = {}
    for n in range(0, len(texts), 16):
        part = texts[n:n + 16]
        ids = tok([t for _, t in part], return_tensors='pt', padding=True, add_special_tokens=False)
        with torch.inference_mode():
            got = model.generate(**ids, max_new_tokens=longest, do_sample=False)
        for (i, _), row in zip(part, got):
            out[i] = tok.decode(row[ids['input_ids'].shape[1]:], skip_special_tokens=True).strip()
        print(n + len(part), 'of', len(texts), flush=True)
    return out


prompts = [p for q in json.load(open(f'{folder}/prompts.json')) for p in q['prompts']]
replies = ask([(p['id'], p['system'], p['user']) for p in prompts], 45)
checks = ask([(p['id'], p['checkSystem'], p['checkUser']) for p in prompts if 'NONE' not in replies[p['id']]], 3)
json.dump({i: {'reply': r, 'check': checks.get(i)} for i, r in replies.items()}, open(f'{folder}/replies.json', 'w'), indent=1)
