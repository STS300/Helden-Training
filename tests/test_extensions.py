import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from .test_api import HEADERS, MP4, client, create_app, setup_training, start, log_path


def test_muscle_roles_and_history(client):
    profile, exercise, plan = setup_training(client)
    path = f"/api/exercises/{exercise['id']}"
    body = {'name': 'Kniebeugen', 'categories': ['Beine'], 'primary_muscle': 'Quadrizeps',
            'secondary_muscles': ['Gesäß', 'Bauch', 'Waden']}
    for invalid in (['Bauch'] * 2, ['Quadrizeps'], ['X'], ['Gesäß', 'Waden', 'Bauch', 'Brust']):
        assert client.put(path, json={**body, 'secondary_muscles': invalid}).status_code == 422
    assert client.put(path, json={**body, 'primary_muscle': ''}).status_code == 422
    assert client.put(path, json=body).json()['muscles'] == 'Quadrizeps, Gesäß, Bauch, Waden'
    session = start(client, profile, plan)
    assert session['items'][0]['exercise']['secondary_muscles'] == body['secondary_muscles']
    progress = f"/api/profiles/{profile['id']}/progress"
    for i in (1, 2):
        client.put(log_path(session, i), json={'weight': 25, 'reps': 10})
    assert client.get(progress).json() == []
    client.post(f"/api/sessions/{session['id']}/finish")
    client.put(path, json={**body, 'primary_muscle': 'Brust'})
    point, = client.get(progress).json()
    assert point['primary'] == 'Quadrizeps' and point['secondary'] == body['secondary_muscles']
    assert point['volume'] == 500 and point['peak'] == 25 and point['achieved'] == 1
    other = client.post('/api/profiles', json={'name':'B'}).json()
    assert not client.get(f"/api/profiles/{other['id']}/progress").json()


def restore(client, data):
    token = client.post('/api/restore').json()['id']
    path = '/api/restore/' + token
    for offset in range(0,len(data),262144):
        assert client.post(f'{path}?offset={offset}',content=data[offset:offset+262144]).status_code == 200
    return client.post(path + '/confirm')


def test_zip_and_cleanup(client, tmp_path):
    profile, exercise, plan = setup_training(client)
    path = f"/api/exercises/{exercise['id']}/video"
    def upload(data):
        assert client.put(path, content=data, headers={'Content-Type':'video/mp4'}).status_code == 200
    upload(MP4)
    session = start(client, profile, plan)
    upload(MP4 + b'old')
    upload(MP4 + bytes(300000))
    assert client.get('/api/storage').json()['count'] == 1
    client.delete('/api/storage')
    assert client.get('/api/storage').json()['count'] == 0
    backup = client.get('/api/backup')
    assert backup.status_code == 200
    with TestClient(create_app(tmp_path/'fresh', ingress_only=False), headers=HEADERS) as fresh:
        assert restore(fresh,client.get('/api/export').content).status_code == 409
        assert restore(fresh,backup.content).status_code == 200
        assert fresh.get(path).content == MP4 + bytes(300000)
        assert fresh.get(f"/api/sessions/{session['id']}/items/{session['items'][0]['id']}/video").content == MP4
        assert restore(fresh,backup.content).status_code == 200


def test_import_rollback_and_legacy(client):
    setup_training(client)
    data = client.get('/api/export').json()
    original = data['tables']
    assert restore(client,json.dumps(data).encode()).status_code == 200
    row = original['exercises'][0]
    del row['secondary_muscles'], row['primary_muscle']
    row['muscles'] = 'Freitext'
    assert restore(client,json.dumps(data).encode()).status_code == 200
    row['video'] = '../training.sqlite'
    assert restore(client,json.dumps(data).encode()).status_code == 422
    assert client.get('/api/exercises').json()[0]['muscles'] == 'Freitext'
    assert len(client.get('/api/plans').json()) == 1


def test_profile_archive_holds_write_lock(client, monkeypatch):
    profile, _, plan = setup_training(client)
    original = sqlite3.connect
    class Checked(sqlite3.Connection):
        def execute(self, sql, *args):
            if sql.startswith('UPDATE profiles SET archived'):
                assert self.in_transaction
            return super().execute(sql,*args)
    monkeypatch.setattr(sqlite3,'connect',lambda *a,**k:original(*a,**k,factory=Checked))
    with ThreadPoolExecutor() as pool:
        archive = pool.submit(client.delete, f"/api/profiles/{profile['id']}")
        training = client.post('/api/sessions',json={'profile_id':profile['id'],'plan_id':plan['id']})
        assert (archive.result().status_code,training.status_code) in [(204,404),(409,201)]
