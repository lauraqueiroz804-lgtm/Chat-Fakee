
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const servidor = http.createServer(app);
const io = new Server(servidor);

app.use(express.static(path.join(__dirname)));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

const usuarios = new Map();
const grupos = new Map();
const mensagens = new Map();

function normalizar(nome) {
    return nome.trim().toLowerCase();
}

function idPrivado(nome1, nome2) {
    const nomes = [normalizar(nome1), normalizar(nome2)].sort();
    return `privada:${nomes[0]}:${nomes[1]}`;
}

function atualizarListas() {
    for (const [socketId, nome] of usuarios) {
        const socket = io.sockets.sockets.get(socketId);
        if (!socket) continue;

        const listaUsuarios = [...new Set(
            [...usuarios.values()].filter(
                usuario => normalizar(usuario) !== normalizar(nome)
            )
        )];

        const listaGrupos = [...grupos.values()]
            .filter(grupo =>
                grupo.membros.includes(normalizar(nome))
            )
            .map(grupo => ({
                id: grupo.id,
                nome: grupo.nome
            }));

        socket.emit('dados iniciais', {
            usuarios: listaUsuarios,
            grupos: listaGrupos
        });
    }
}

io.on('connection', (socket) => {

    // ENTRAR NO CHAT
    socket.on('entrar', (nomeInformado) => {
        const nome = String(nomeInformado || '').trim();

        if (nome.length < 2 || nome.length > 20) {
            socket.emit('erro', 'Digite um nome com 2 a 20 caracteres.');
            return;
        }

        const existe = [...usuarios.values()].some(
            usuario => normalizar(usuario) === normalizar(nome)
        );

        if (existe) {
            socket.emit('erro', 'Esse nome já está sendo usado.');
            return;
        }

        usuarios.set(socket.id, nome);
        socket.data.nome = nome;

        socket.emit('entrada ok', nome);
        atualizarListas();
    });

    // ABRIR CONVERSA
    socket.on('entrar conversa', (dados) => {
        const nome = socket.data.nome;
        if (!nome) return;

        let conversaId;

        if (dados.tipo === 'privada') {
            const outro = String(dados.usuario || '').trim();

            const existe = [...usuarios.values()].some(
                usuario => normalizar(usuario) === normalizar(outro)
            );

            if (!existe || normalizar(nome) === normalizar(outro)) {
                socket.emit('erro', 'Usuário não encontrado ou desconectado.');
                return;
            }

            conversaId = idPrivado(nome, outro);

        } else if (dados.tipo === 'grupo') {
            const grupo = grupos.get(dados.id);

            if (!grupo || !grupo.membros.includes(normalizar(nome))) {
                socket.emit('erro', 'Você não participa deste grupo.');
                return;
            }

            conversaId = `grupo:${grupo.id}`;

        } else {
            return;
        }

        // Sair da conversa anterior
        if (socket.data.conversaAtual) {
            socket.leave(socket.data.conversaAtual);
        }

        // Entrar na nova conversa
        socket.data.conversaAtual = conversaId;
        socket.join(conversaId);

        // Enviar somente o histórico desta conversa
        socket.emit('historico', {
            conversaId: conversaId,
            mensagens: mensagens.get(conversaId) || []
        });
    });

    // ENVIAR MENSAGEM
    socket.on('enviar mensagem', (texto) => {
        const nome = socket.data.nome;
        const conversaId = socket.data.conversaAtual;

        if (!nome || !conversaId) return;

        const conteudo = String(texto || '').trim();
        if (!conteudo) return;

        const mensagem = {
            conversaId: conversaId,
            nome: nome,
            texto: conteudo,
            horario: new Date().toLocaleTimeString('pt-BR', {
                hour: '2-digit',
                minute: '2-digit'
            })
        };

        if (!mensagens.has(conversaId)) {
            mensagens.set(conversaId, []);
        }

        mensagens.get(conversaId).push(mensagem);

        // Envia somente aos participantes desta conversa
        io.to(conversaId).emit('nova mensagem', mensagem);
    });

    // CRIAR GRUPO
    socket.on('criar grupo', (dados) => {
        const criador = socket.data.nome;
        if (!criador) return;

        const nomeGrupo = String(dados.nome || '').trim();

        if (nomeGrupo.length < 2 || nomeGrupo.length > 30) {
            socket.emit('erro', 'O nome do grupo deve ter entre 2 e 30 caracteres.');
            return;
        }

        const selecionados = Array.isArray(dados.membros)
            ? dados.membros
            : [];

        const nomesOnline = [...usuarios.values()];

        const membrosValidos = selecionados.filter(nome =>
            nomesOnline.some(
                online => normalizar(online) === normalizar(nome)
            )
        );

        const membros = [...new Set([
            normalizar(criador),
            ...membrosValidos.map(normalizar)
        ])];

        if (membros.length < 2) {
            socket.emit('erro', 'Selecione pelo menos uma pessoa.');
            return;
        }

        const id = crypto.randomUUID();

        grupos.set(id, {
            id,
            nome: nomeGrupo,
            membros
        });

        atualizarListas();

        socket.emit('grupo criado', {
            id,
            nome: nomeGrupo
        });
    });

    // DESCONECTAR
    socket.on('disconnect', () => {
        usuarios.delete(socket.id);
        atualizarListas();
    });
});

servidor.listen(3000, () => {
    console.log('Servidor iniciado em http://');
});
