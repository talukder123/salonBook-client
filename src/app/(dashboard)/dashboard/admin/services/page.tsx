
import React from 'react';
import ManageServices from '@/components/dashboard/admin/manageServices';
import { headers } from 'next/headers';
import { auth } from '@/lib/auth';

const AdminServicePage = async () => {
    const tokenData = await auth.api.getToken({
        headers: await headers(),
    });

    const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/admin/services?status=all`,
        {
            cache: 'no-store',
            headers: {
                Authorization: `Bearer ${tokenData.token}`,
            },
        }
    );

    if (!res.ok) {
        throw new Error('Failed to fetch services');
    }

    const data = await res.json();

    const services = data.services ?? [];

    return (
        <div>
            <ManageServices services={services} />
        </div>
    );
};

export default AdminServicePage;
