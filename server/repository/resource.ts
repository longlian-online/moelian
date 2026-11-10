import { Status, type Resource } from '_db';
import dayjs from 'dayjs';

export type CreateResourceInput = Pick<
	Resource,
	'type' | 'ext' | 'key' | 'name' | 'size'
>;
export const create = async (data: CreateResourceInput) => {
	return useDB().resource.create({
		data,
	});
};

export type UpdateResourceInput = Partial<Pick<Resource, 'status'>>;
export const updateStatus = async (
	id: Resource['id'],
	data: UpdateResourceInput,
) => {
	return useDB().resource.update({ where: { id: id }, data });
};

export const getResourceById = async (id: Resource['id'], status?: Status) => {
	return useDB().resource.findFirst({
		where: { id, status},
	});
};

export const listResourceByIDs = async (ids: Resource['id'][]) => {
	return useDB().resource.findMany({
		where: { id: { in: ids } },
	});
};

export const getExpiredResources = async () => {
	return useDB().resource.findMany({
		where: {
			status: Status.Disable,
			updated_at: {
				lt: dayjs().subtract(30, 'minutes').toDate(),
			},
		},
	});
};

export const deleteResourceByID = async (id: Resource['id']) => {
	return useDB().resource.delete({ where: { id: id } });
};

export const getResourceByKey = async (key: string)=>{
	return useDB().resource.findFirst({
		where: {
			key
		}
	})
}


/** 抢占与候选产物的续租/启用互斥；更新租期也防止并行清理重复处理。 */
export const claimExpiredResource = async (id: number) => {
	const result = await useDB().resource.updateMany({
		where: {
			id,
			status: Status.Disable,
			updated_at: { lt: dayjs().subtract(30, 'minutes').toDate() },
		},
		data: { cleanup_claimed_at: new Date(), updated_at: new Date() },
	});
	return result.count === 1;
};
